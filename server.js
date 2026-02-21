const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve static files
app.use(express.static('public'));
app.use(express.json());

// In-memory storage
const lobbies = new Map();
const playerSockets = new Map(); // Map socket.id to { lobbyCode, playerId }

// Game states
const GAME_STATES = {
  LOBBY: 'lobby',
  PLAYING: 'playing',
  JUDGING: 'judging',
  ROUND_END: 'round_end',
  GAME_OVER: 'game_over'
};

// Default settings
const DEFAULT_SETTINGS = {
  roundTime: 60,
  judgeTime: 30,
  scoreLimit: 10,
  roundLimit: 0,
  handSize: 10,
  spectatorMode: false
};

// Utility functions
function generateLobbyCode() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function shuffleArray(array) {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function createDeck() {
  return {
    calls: [],
    responses: []
  };
}

function mergeDecks(target, source) {
  target.calls.push(...source.calls);
  target.responses.push(...source.responses);
}

// Lobby class
class Lobby {
  constructor(hostId, hostName) {
    this.code = generateLobbyCode();
    this.hostId = hostId;
    this.players = new Map();
    this.settings = { ...DEFAULT_SETTINGS };
    this.deck = createDeck();
    this.decks = []; // Added deck info
    this.gameState = GAME_STATES.LOBBY;
    this.currentRound = 0;
    this.currentJudge = null;
    this.currentBlackCard = null;
    this.playedCards = new Map(); // playerId -> cards played
    this.judgeTimer = null;
    this.roundTimer = null;
    this.usedCards = {
      calls: [],
      responses: []
    };
    
    this.addPlayer(hostId, hostName);
  }

  addPlayer(playerId, playerName) {
    const player = {
      id: playerId,
      name: playerName,
      hand: [],
      score: 0,
      isHost: playerId === this.hostId,
      isConnected: true,
      hasPlayed: false,
      lastActivity: Date.now()
    };
    this.players.set(playerId, player);
    return player;
  }

  getPlayer(playerId) {
    return this.players.get(playerId);
  }

  removePlayer(playerId) {
    const player = this.players.get(playerId);
    if (player) {
      player.isConnected = false;
    }
  }

  reconnectPlayer(playerId, socketId) {
    const player = this.players.get(playerId);
    if (player) {
      player.isConnected = true;
      player.lastActivity = Date.now();
    }
    return player;
  }

  getConnectedPlayers() {
    return Array.from(this.players.values()).filter(p => p.isConnected);
  }

  getActivePlayers() {
    return this.getConnectedPlayers().filter(p => p.id !== this.currentJudge);
  }

  async addDeck(deckCode) {
    try {
      const response = await fetch(`https://api.crcast.cc/v1/cc/decks/${deckCode}/all`);
      const data = await response.json();
      
      if (data.error !== 0) {
        throw new Error('Failed to fetch deck');
      }

      const deckInfo = {
        code: deckCode,
        name: data.name,
        description: data.description,
        watermark: data.watermark,
        callCount: data.calls.length,
        responseCount: data.responses.length
      };

      this.decks.push(deckInfo);
      
      // Transform cards to our format
      const calls = data.calls.map((call, index) => ({
        id: `${deckCode}-call-${index}`,
        text: call.text,
        deck: deckCode
      }));

      const responses = data.responses.map((response, index) => ({
        id: `${deckCode}-response-${index}`,
        text: response.text[0],
        deck: deckCode
      }));

      this.deck.calls.push(...calls);
      this.deck.responses.push(...responses);

      return deckInfo;
    } catch (error) {
      console.error('Error fetching deck:', error);
      throw error;
    }
  }

  removeDeck(deckCode) {
    this.decks = this.decks.filter(d => d.code !== deckCode);
    this.deck.calls = this.deck.calls.filter(c => c.deck !== deckCode);
    this.deck.responses = this.deck.responses.filter(r => r.deck !== deckCode);
  }

  drawBlackCard() {
    const available = this.deck.calls.filter(c => 
      !this.usedCards.calls.includes(c.id)
    );
    
    if (available.length === 0) {
      // Reshuffle all cards
      this.usedCards.calls = [];
      return this.drawBlackCard();
    }
    
    const card = available[Math.floor(Math.random() * available.length)];
    this.usedCards.calls.push(card.id);
    return card;
  }

  drawWhiteCards(count) {
    const cards = [];
    for (let i = 0; i < count; i++) {
      const available = this.deck.responses.filter(r => 
        !this.usedCards.responses.includes(r.id)
      );
      
      if (available.length === 0) {
        // Reshuffle all cards
        this.usedCards.responses = [];
        return this.drawWhiteCards(count);
      }
      
      const card = available[Math.floor(Math.random() * available.length)];
      this.usedCards.responses.push(card.id);
      cards.push(card);
    }
    return cards;
  }

  dealHands() {
    for (const player of this.players.values()) {
      if (player.isConnected && player.id !== this.currentJudge) {
        const cardsNeeded = this.settings.handSize - player.hand.length;
        if (cardsNeeded > 0) {
          const newCards = this.drawWhiteCards(cardsNeeded);
          player.hand.push(...newCards);
        }
      }
    }
  }

  startGame() {
    if (this.players.size < 3) {
      return { success: false, message: 'Need at least 3 players to start' };
    }

    if (this.deck.calls.length === 0 || this.deck.responses.length === 0) {
      return { success: false, message: 'Need at least one deck to play' };
    }

    this.gameState = GAME_STATES.PLAYING;
    this.currentRound = 1;
    
    // Set first judge (host or random)
    const playerIds = Array.from(this.players.keys());
    this.currentJudge = playerIds[0];
    
    // Deal initial hands
    this.dealHands();
    
    // Draw first black card
    this.currentBlackCard = this.drawBlackCard();
    
    return { success: true };
  }

  startNewRound() {
    this.gameState = GAME_STATES.PLAYING;
    this.playedCards.clear();
    this.currentRound++;
    
    // Reset player states
    for (const player of this.players.values()) {
      player.hasPlayed = false;
    }
    
    // Rotate judge
    const playerIds = Array.from(this.players.keys());
    const currentIndex = playerIds.indexOf(this.currentJudge);
    this.currentJudge = playerIds[(currentIndex + 1) % playerIds.length];
    
    // Deal cards
    this.dealHands();
    
    // Draw new black card
    this.currentBlackCard = this.drawBlackCard();
  }

  playCards(playerId, cardIds) {
    if (this.gameState !== GAME_STATES.PLAYING) {
      return { success: false, message: 'Not in playing phase' };
    }

    if (playerId === this.currentJudge) {
      return { success: false, message: 'Judge cannot play cards' };
    }

    const player = this.players.get(playerId);
    if (!player || player.hasPlayed) {
      return { success: false, message: 'Cannot play cards' };
    }

    // Get blank count from black card
    const blankCount = this.currentBlackCard.text.length - 1;
    if (cardIds.length !== blankCount) {
      return { success: false, message: `Need to play ${blankCount} cards` };
    }

    // Find and remove cards from hand
    const playedCards = [];
    for (const cardId of cardIds) {
      const cardIndex = player.hand.findIndex(c => c.id === cardId);
      if (cardIndex === -1) {
        return { success: false, message: 'Invalid card' };
      }
      playedCards.push(player.hand.splice(cardIndex, 1)[0]);
    }

    this.playedCards.set(playerId, playedCards);
    player.hasPlayed = true;

    return { success: true, playedCards };
  }

  allPlayersPlayed() {
    const activePlayers = this.getActivePlayers();
    return activePlayers.every(p => p.hasPlayed);
  }

  startJudging() {
    this.gameState = GAME_STATES.JUDGING;
  }

  selectWinner(cardIds) {
    // Find who played these cards
    let winnerId = null;
    for (const [playerId, cards] of this.playedCards) {
      if (cards.map(c => c.id).join(',') === cardIds.join(',')) {
        winnerId = playerId;
        break;
      }
    }

    if (!winnerId) {
      return { success: false, message: 'Invalid selection' };
    }

    const winner = this.players.get(winnerId);
    winner.score += 1;

    this.gameState = GAME_STATES.ROUND_END;

    return { success: true, winner };
  }

  checkGameOver() {
    if (this.settings.roundLimit > 0 && this.currentRound >= this.settings.roundLimit) {
      this.gameState = GAME_STATES.GAME_OVER;
      return true;
    }
    for (const player of this.players.values()) {
      if (player.score >= this.settings.scoreLimit) {
        this.gameState = GAME_STATES.GAME_OVER;
        return true;
      }
    }
    return false;
  }

  getPublicState() {
    return {
      code: this.code,
      hostId: this.hostId,
      players: Array.from(this.players.values()).map(p => ({
        id: p.id,
        name: p.name,
        score: p.score,
        isHost: p.isHost,
        isConnected: p.isConnected,
        hasPlayed: p.hasPlayed
      })),
      settings: this.settings,
      decks: this.decks,
      gameState: this.gameState,
      currentRound: this.currentRound,
      currentJudge: this.currentJudge,
      currentBlackCard: this.currentBlackCard,
      playedCards: this.gameState === GAME_STATES.JUDGING || this.gameState === GAME_STATES.ROUND_END
        ? Array.from(this.playedCards.values())
        : null,
      cardsPlayedCount: this.playedCards.size
    };
  }
}

// Routes
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/:code', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Socket.io handlers
io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  // Create lobby
  socket.on('create-lobby', async (data) => {
    const { playerName } = data;
    
    if (!playerName || playerName.trim().length === 0) {
      socket.emit('error', { message: 'Player name is required' });
      return;
    }

    const playerId = uuidv4();
    const lobby = new Lobby(playerId, playerName.trim());
    lobbies.set(lobby.code, lobby);

    playerSockets.set(socket.id, { lobbyCode: lobby.code, playerId });
    socket.join(lobby.code);

    socket.emit('lobby-created', {
      lobbyCode: lobby.code,
      playerId: playerId,
      isHost: true,
      lobbyState: lobby.getPublicState()
    });
  });

  // Join lobby
  socket.on('join-lobby', (data) => {
    const { lobbyCode, playerName } = data;
    
    if (!playerName || playerName.trim().length === 0) {
      socket.emit('error', { message: 'Player name is required' });
      return;
    }

    const lobby = lobbies.get(lobbyCode.toUpperCase());
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    // Check if player is rejoining
    let player = null;
    for (const [id, p] of lobby.players) {
      if (p.name.toLowerCase() === playerName.trim().toLowerCase() && !p.isConnected) {
        player = p;
        lobby.reconnectPlayer(id, socket.id);
        playerSockets.set(socket.id, { lobbyCode: lobby.code, playerId: id });
        socket.join(lobby.code);
        
        socket.emit('lobby-joined', {
          lobbyCode: lobby.code,
          playerId: id,
          isHost: p.isHost,
          lobbyState: lobby.getPublicState(),
          hand: player.hand
        });
        
        io.to(lobby.code).emit('lobby-updated', lobby.getPublicState());
        return;
      }
    }

    // New player
    const playerId = uuidv4();
    player = lobby.addPlayer(playerId, playerName.trim());
    playerSockets.set(socket.id, { lobbyCode: lobby.code, playerId });
    socket.join(lobby.code);

    socket.emit('lobby-joined', {
      lobbyCode: lobby.code,
      playerId: playerId,
      isHost: false,
      lobbyState: lobby.getPublicState(),
      hand: player.hand
    });

    io.to(lobby.code).emit('lobby-updated', lobby.getPublicState());
  });

  // Rejoin with player ID
  socket.on('rejoin-lobby', (data) => {
    const { lobbyCode, playerId } = data;
    
    const lobby = lobbies.get(lobbyCode.toUpperCase());
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    const player = lobby.getPlayer(playerId);
    if (!player) {
      socket.emit('error', { message: 'Player not found in lobby' });
      return;
    }

    lobby.reconnectPlayer(playerId, socket.id);
    playerSockets.set(socket.id, { lobbyCode: lobby.code, playerId });
    socket.join(lobby.code);

    socket.emit('lobby-joined', {
      lobbyCode: lobby.code,
      playerId: playerId,
      isHost: player.isHost,
      lobbyState: lobby.getPublicState(),
      hand: player.hand
    });

    io.to(lobby.code).emit('lobby-updated', lobby.getPublicState());
  });

  // Add deck
  socket.on('add-deck', async (data) => {
    const { deckCode } = data;
    const playerInfo = playerSockets.get(socket.id);
    
    if (!playerInfo) {
      socket.emit('error', { message: 'Not in a lobby' });
      return;
    }

    const lobby = lobbies.get(playerInfo.lobbyCode);
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    if (lobby.hostId !== playerInfo.playerId) {
      socket.emit('error', { message: 'Only host can add decks' });
      return;
    }

    try {
      const deckInfo = await lobby.addDeck(deckCode);
      io.to(lobby.code).emit('deck-added', deckInfo);
      io.to(lobby.code).emit('lobby-updated', lobby.getPublicState());
    } catch (error) {
      socket.emit('error', { message: 'Failed to fetch deck. Please check the deck code.' });
    }
  });

  // Remove deck
  socket.on('remove-deck', (data) => {
    const { deckCode } = data;
    const playerInfo = playerSockets.get(socket.id);
    
    if (!playerInfo) {
      socket.emit('error', { message: 'Not in a lobby' });
      return;
    }

    const lobby = lobbies.get(playerInfo.lobbyCode);
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    if (lobby.hostId !== playerInfo.playerId) {
      socket.emit('error', { message: 'Only host can remove decks' });
      return;
    }

    lobby.removeDeck(deckCode);
    io.to(lobby.code).emit('deck-removed', { deckCode });
    io.to(lobby.code).emit('lobby-updated', lobby.getPublicState());
  });

  // Update settings
  socket.on('update-settings', (data) => {
    const playerInfo = playerSockets.get(socket.id);
    
    if (!playerInfo) {
      socket.emit('error', { message: 'Not in a lobby' });
      return;
    }

    const lobby = lobbies.get(playerInfo.lobbyCode);
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    if (lobby.hostId !== playerInfo.playerId) {
      socket.emit('error', { message: 'Only host can update settings' });
      return;
    }

    const oldSettings = { ...lobby.settings };
    Object.assign(lobby.settings, data);
    
    const changes = [];
    if (oldSettings.roundTime !== lobby.settings.roundTime) {
      changes.push(`Round time: ${lobby.settings.roundTime}s`);
    }
    if (oldSettings.judgeTime !== lobby.settings.judgeTime) {
      changes.push(`Judge time: ${lobby.settings.judgeTime}s`);
    }
    if (oldSettings.scoreLimit !== lobby.settings.scoreLimit) {
      changes.push(`Score limit: ${lobby.settings.scoreLimit}`);
    }
    if (oldSettings.roundLimit !== lobby.settings.roundLimit) {
      changes.push(`Round limit: ${lobby.settings.roundLimit || 'unlimited'}`);
    }
    if (oldSettings.handSize !== lobby.settings.handSize) {
      changes.push(`Hand size: ${lobby.settings.handSize}`);
    }

    if (lobby.gameState === GAME_STATES.PLAYING && lobby.roundTimer) {
      clearInterval(lobby.roundTimer);
      startRoundTimer(lobby, lobby.settings.roundTime);
    } else if (lobby.gameState === GAME_STATES.JUDGING && lobby.judgeTimer) {
      clearInterval(lobby.judgeTimer);
      startJudgeTimer(lobby, lobby.settings.judgeTime);
    }

    io.to(lobby.code).emit('settings-updated', { 
      settings: lobby.settings, 
      changes,
      midRound: lobby.gameState === GAME_STATES.PLAYING || lobby.gameState === GAME_STATES.JUDGING
    });
    io.to(lobby.code).emit('lobby-updated', lobby.getPublicState());
  });

  // Start game
  socket.on('start-game', () => {
    const playerInfo = playerSockets.get(socket.id);
    
    if (!playerInfo) {
      socket.emit('error', { message: 'Not in a lobby' });
      return;
    }

    const lobby = lobbies.get(playerInfo.lobbyCode);
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    if (lobby.hostId !== playerInfo.playerId) {
      socket.emit('error', { message: 'Only host can start the game' });
      return;
    }

    const result = lobby.startGame();
    if (!result.success) {
      socket.emit('error', { message: result.message });
      return;
    }

    // Send game state to all players
    io.to(lobby.code).emit('game-started', lobby.getPublicState());
    
    // Send hands to individual players
    for (const [playerId, player] of lobby.players) {
      if (player.isConnected && playerId !== lobby.currentJudge) {
        const sockets = Array.from(playerSockets.entries())
          .filter(([_, info]) => info.lobbyCode === lobby.code && info.playerId === playerId);
        sockets.forEach(([sockId]) => {
          io.to(sockId).emit('hand-updated', player.hand);
        });
      }
    }

    // Start round timer
    startRoundTimer(lobby);
  });

  // Play cards
  socket.on('play-cards', (data) => {
    const { cardIds } = data;
    const playerInfo = playerSockets.get(socket.id);
    
    if (!playerInfo) {
      socket.emit('error', { message: 'Not in a lobby' });
      return;
    }

    const lobby = lobbies.get(playerInfo.lobbyCode);
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    const result = lobby.playCards(playerInfo.playerId, cardIds);
    if (!result.success) {
      socket.emit('error', { message: result.message });
      return;
    }

    // Update player's hand
    const player = lobby.getPlayer(playerInfo.playerId);
    socket.emit('hand-updated', player.hand);
    socket.emit('cards-played', { success: true });

    // Update lobby state
    io.to(lobby.code).emit('lobby-updated', lobby.getPublicState());

    // Check if all players have played
    if (lobby.allPlayersPlayed()) {
      clearTimeout(lobby.roundTimer);
      lobby.startJudging();
      io.to(lobby.code).emit('judging-phase', lobby.getPublicState());
      startJudgeTimer(lobby);
    }
  });

  // Select winner
  socket.on('select-winner', (data) => {
    const { cardIds } = data;
    const playerInfo = playerSockets.get(socket.id);
    
    if (!playerInfo) {
      socket.emit('error', { message: 'Not in a lobby' });
      return;
    }

    const lobby = lobbies.get(playerInfo.lobbyCode);
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    if (lobby.currentJudge !== playerInfo.playerId) {
      socket.emit('error', { message: 'Only judge can select winner' });
      return;
    }

    clearTimeout(lobby.judgeTimer);
    const result = lobby.selectWinner(cardIds);
    if (!result.success) {
      socket.emit('error', { message: result.message });
      return;
    }

    io.to(lobby.code).emit('round-winner', {
      winner: result.winner,
      cards: lobby.playedCards.get(result.winner.id),
      blackCard: lobby.currentBlackCard
    });

    // Check for game over
    if (lobby.checkGameOver()) {
      io.to(lobby.code).emit('game-over', {
        winner: result.winner,
        lobbyState: lobby.getPublicState()
      });
    } else {
      // Auto-start next round after delay
      setTimeout(() => {
        if (lobby.gameState === GAME_STATES.ROUND_END) {
          lobby.startNewRound();
          io.to(lobby.code).emit('new-round', lobby.getPublicState());
          
          // Send hands to individual players
          for (const [playerId, player] of lobby.players) {
            if (player.isConnected && playerId !== lobby.currentJudge) {
              const sockets = Array.from(playerSockets.entries())
                .filter(([_, info]) => info.lobbyCode === lobby.code && info.playerId === playerId);
              sockets.forEach(([sockId]) => {
                io.to(sockId).emit('hand-updated', player.hand);
              });
            }
          }
          
          startRoundTimer(lobby);
        }
      }, 5000);
    }
  });

  // Start next round (host only)
  socket.on('start-next-round', () => {
    const playerInfo = playerSockets.get(socket.id);
    
    if (!playerInfo) {
      socket.emit('error', { message: 'Not in a lobby' });
      return;
    }

    const lobby = lobbies.get(playerInfo.lobbyCode);
    if (!lobby) {
      socket.emit('error', { message: 'Lobby not found' });
      return;
    }

    if (lobby.hostId !== playerInfo.playerId) {
      socket.emit('error', { message: 'Only host can start next round' });
      return;
    }

    if (lobby.gameState !== GAME_STATES.ROUND_END && lobby.gameState !== GAME_STATES.GAME_OVER) {
      socket.emit('error', { message: 'Cannot start next round now' });
      return;
    }

    if (lobby.gameState === GAME_STATES.GAME_OVER) {
      // Reset game
      lobby.gameState = GAME_STATES.LOBBY;
      lobby.currentRound = 0;
      lobby.currentJudge = null;
      lobby.currentBlackCard = null;
      lobby.playedCards.clear();
      for (const player of lobby.players.values()) {
        player.score = 0;
        player.hand = [];
        player.hasPlayed = false;
      }
      lobby.usedCards = { calls: [], responses: [] };
      io.to(lobby.code).emit('game-reset', lobby.getPublicState());
    } else {
      lobby.startNewRound();
      io.to(lobby.code).emit('new-round', lobby.getPublicState());
      
      // Send hands to individual players
      for (const [playerId, player] of lobby.players) {
        if (player.isConnected && playerId !== lobby.currentJudge) {
          const sockets = Array.from(playerSockets.entries())
            .filter(([_, info]) => info.lobbyCode === lobby.code && info.playerId === playerId);
          sockets.forEach(([sockId]) => {
            io.to(sockId).emit('hand-updated', player.hand);
          });
        }
      }
      
      startRoundTimer(lobby);
    }
  });

  // Get lobby info
  socket.on('get-lobby-info', (data) => {
    const { lobbyCode } = data;
    const lobby = lobbies.get(lobbyCode.toUpperCase());
    
    if (!lobby) {
      socket.emit('lobby-info', { exists: false });
      return;
    }

    socket.emit('lobby-info', {
      exists: true,
      playerCount: lobby.getConnectedPlayers().length,
      gameState: lobby.gameState
    });
  });

  // Disconnect
  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
    
    const playerInfo = playerSockets.get(socket.id);
    if (playerInfo) {
      const lobby = lobbies.get(playerInfo.lobbyCode);
      if (lobby) {
        lobby.removePlayer(playerInfo.playerId);
        io.to(lobby.code).emit('lobby-updated', lobby.getPublicState());
      }
      playerSockets.delete(socket.id);
    }
  });

  function startRoundTimer(lobby, initialTime = null) {
    if (lobby.roundTimer) {
      clearInterval(lobby.roundTimer);
    }
    
    let timeLeft = initialTime !== null ? initialTime : lobby.settings.roundTime;
    
    io.to(lobby.code).emit('timer-update', { type: 'round', timeLeft });
    
    lobby.roundTimer = setInterval(() => {
      timeLeft--;
      io.to(lobby.code).emit('timer-update', { type: 'round', timeLeft });
      
      if (timeLeft <= 0) {
        clearInterval(lobby.roundTimer);
        lobby.roundTimer = null;
        
        if (lobby.gameState === GAME_STATES.PLAYING) {
          if (lobby.playedCards.size > 0) {
            lobby.startJudging();
            io.to(lobby.code).emit('judging-phase', lobby.getPublicState());
            startJudgeTimer(lobby);
          } else {
            io.to(lobby.code).emit('round-skipped', { message: 'No one played cards!' });
            setTimeout(() => {
              if (lobby.gameState === GAME_STATES.PLAYING) {
                lobby.startNewRound();
                io.to(lobby.code).emit('new-round', lobby.getPublicState());
                for (const [playerId, player] of lobby.players) {
                  if (player.isConnected && playerId !== lobby.currentJudge) {
                    const sockets = Array.from(playerSockets.entries())
                      .filter(([_, info]) => info.lobbyCode === lobby.code && info.playerId === playerId);
                    sockets.forEach(([sockId]) => {
                      io.to(sockId).emit('hand-updated', player.hand);
                    });
                  }
                }
                startRoundTimer(lobby);
              }
            }, 3000);
          }
        }
      }
    }, 1000);
  }

  function startJudgeTimer(lobby, initialTime = null) {
    if (lobby.judgeTimer) {
      clearInterval(lobby.judgeTimer);
    }
    
    let timeLeft = initialTime !== null ? initialTime : lobby.settings.judgeTime;
    
    io.to(lobby.code).emit('timer-update', { type: 'judge', timeLeft });
    
    lobby.judgeTimer = setInterval(() => {
      timeLeft--;
      io.to(lobby.code).emit('timer-update', { type: 'judge', timeLeft });
      
      if (timeLeft <= 0) {
        clearInterval(lobby.judgeTimer);
        lobby.judgeTimer = null;
        
        if (lobby.gameState === GAME_STATES.JUDGING && lobby.playedCards.size > 0) {
          const entries = Array.from(lobby.playedCards.entries());
          const [winnerId, cards] = entries[Math.floor(Math.random() * entries.length)];
          
          const result = lobby.selectWinner(cards.map(c => c.id));
          if (result.success) {
            io.to(lobby.code).emit('round-winner', {
              winner: result.winner,
              cards: cards,
              blackCard: lobby.currentBlackCard,
              autoSelected: true
            });
            
            if (!lobby.checkGameOver()) {
              setTimeout(() => {
                if (lobby.gameState === GAME_STATES.ROUND_END) {
                  lobby.startNewRound();
                  io.to(lobby.code).emit('new-round', lobby.getPublicState());
                  
                  for (const [playerId, player] of lobby.players) {
                    if (player.isConnected && playerId !== lobby.currentJudge) {
                      const sockets = Array.from(playerSockets.entries())
                        .filter(([_, info]) => info.lobbyCode === lobby.code && info.playerId === playerId);
                      sockets.forEach(([sockId]) => {
                        io.to(sockId).emit('hand-updated', player.hand);
                      });
                    }
                  }
                  
                  startRoundTimer(lobby);
                }
              }, 5000);
            }
          }
        }
      }
    }, 1000);
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
