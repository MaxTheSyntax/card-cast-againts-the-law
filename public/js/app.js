// Cards Against Humanity Online - Frontend

// Theme Switcher Logic
const savedTheme = localStorage.getItem('cah-theme') || '1';
document.body.setAttribute('data-theme', savedTheme);

document.addEventListener('DOMContentLoaded', () => {
  const select = document.getElementById('theme-select');
  if (select) {
    select.value = savedTheme;
    select.addEventListener('change', (e) => {
      const newTheme = e.target.value;
      document.body.setAttribute('data-theme', newTheme);
      localStorage.setItem('cah-theme', newTheme);
    });
  }
});

// Socket.io connection
const socket = io();

// Game State
let gameState = {
  lobbyCode: null,
  playerId: null,
  isHost: false,
  isJudge: false,
  hand: [],
  selectedCards: [],
  lobbyState: null,
  settings: {
    roundTime: 60,
    judgeTime: 30,
    scoreLimit: 10,
    roundLimit: 0,
    handSize: 10
  }
};

// DOM Elements
const screens = {
  menu: document.getElementById('menu-screen'),
  lobby: document.getElementById('lobby-screen'),
  game: document.getElementById('game-screen')
};

const elements = {
  // Menu
  usernameInput: document.getElementById('username-input'),
  lobbyCodeInput: document.getElementById('lobby-code-input'),
  createLobbyBtn: document.getElementById('create-lobby-btn'),
  joinLobbyBtn: document.getElementById('join-lobby-btn'),
  
  // Lobby
  lobbyCodeText: document.getElementById('lobby-code-text'),
  copyLinkBtn: document.getElementById('copy-link-btn'),
  settingsBtn: document.getElementById('settings-btn'),
  startGameBtn: document.getElementById('start-game-btn'),
  playersList: document.getElementById('players-list'),
  deckCodeInput: document.getElementById('deck-code-input'),
  addDeckBtn: document.getElementById('add-deck-btn'),
  decksList: document.getElementById('decks-list'),
  
  // Game
  roundNumber: document.getElementById('round-number'),
  timerDisplay: document.getElementById('timer-display'),
  timerValue: document.getElementById('timer-value'),
  gameSettingsBtn: document.getElementById('game-settings-btn'),
  leaveGameBtn: document.getElementById('leave-game-btn'),
  scoreboard: document.getElementById('scoreboard'),
  scoreboardToggle: document.getElementById('scoreboard-toggle'),
  scoreboardContent: document.getElementById('scoreboard-content'),
  blackCard: document.getElementById('black-card'),
  judgeName: document.getElementById('judge-name'),
  playedCardsArea: document.getElementById('played-cards-area'),
  playedCardsTitle: document.getElementById('played-cards-title'),
  playedCardsContainer: document.getElementById('played-cards-container'),
  handArea: document.getElementById('hand-area'),
  handContainer: document.getElementById('hand-container'),
  cardsNeeded: document.getElementById('cards-needed'),
  clearSelectionBtn: document.getElementById('clear-selection-btn'),
  playCardsBtn: document.getElementById('play-cards-btn'),
  judgePanel: document.getElementById('judge-panel'),
  judgeCardsContainer: document.getElementById('judge-cards-container'),
  roundEndOverlay: document.getElementById('round-end-overlay'),
  winnerAnnouncement: document.getElementById('winner-announcement'),
  winningCards: document.getElementById('winning-cards'),
  winnerName: document.getElementById('winner-name'),
  nextRoundBtn: document.getElementById('next-round-btn'),
  gameOverOverlay: document.getElementById('game-over-overlay'),
  finalScores: document.getElementById('final-scores'),
  gameWinner: document.getElementById('game-winner'),
  playAgainBtn: document.getElementById('play-again-btn'),
  
  // Modal
  settingsModal: document.getElementById('settings-modal'),
  closeSettings: document.getElementById('close-settings'),
  saveSettingsBtn: document.getElementById('save-settings-btn'),
  settingRoundTime: document.getElementById('setting-round-time'),
  settingJudgeTime: document.getElementById('setting-judge-time'),
  settingScoreLimit: document.getElementById('setting-score-limit'),
  settingRoundLimit: document.getElementById('setting-round-limit'),
  settingHandSize: document.getElementById('setting-hand-size'),
  
  // Loading
  loadingOverlay: document.getElementById('loading-overlay'),
  
  // Toast
  toastContainer: document.getElementById('toast-container')
};

// Utility Functions
function showScreen(screenName) {
  Object.values(screens).forEach(screen => screen.classList.remove('active'));
  screens[screenName].classList.add('active');
}

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  elements.toastContainer.appendChild(toast);
  
  setTimeout(() => {
    toast.style.animation = 'fadeOut 0.3s ease forwards';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

function showLoading(show = true) {
  elements.loadingOverlay.classList.toggle('active', show);
}

function copyToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      showToast('Link copied to clipboard!', 'success');
    }).catch(() => {
      fallbackCopy(text);
    });
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand('copy');
    showToast('Link copied to clipboard!', 'success');
  } catch (e) {
    showToast('Failed to copy link', 'error');
  }
  document.body.removeChild(textarea);
}

function generatePlayerColor(name) {
  const colors = [
    '#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7',
    '#DDA0DD', '#98D8C8', '#F7DC6F', '#BB8FCE', '#85C1E9'
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

function renderBlackCard(card) {
  if (!card) {
    elements.blackCard.innerHTML = '';
    return;
  }
  
  let html = '';
  card.text.forEach((part, index) => {
    if (index < card.text.length - 1) {
      html += `<span>${part}</span><span class="blank">______</span>`;
    } else if (part) {
      html += `<span>${part}</span>`;
    }
  });
  
  elements.blackCard.innerHTML = html;
}

function renderWhiteCard(card, isSelected = false, showWatermark = false) {
  const watermark = card.deck || '';
  return `<div class="white-card ${isSelected ? 'selected' : ''}" data-card-id="${card.id}"><div class="white-card-text">${card.text.replace(/\n/g, '<br>')}</div>${showWatermark ? `<div class="white-card-watermark">${watermark}</div>` : ''}</div>`;
}

function updateHand() {
  const handHtml = gameState.hand.map(card => 
    renderWhiteCard(card, gameState.selectedCards.includes(card.id), true)
  ).join('');
  
  elements.handContainer.innerHTML = handHtml;
  
  // Add click handlers
  elements.handContainer.querySelectorAll('.white-card').forEach(cardEl => {
    cardEl.addEventListener('click', () => handleCardClick(cardEl.dataset.cardId));
  });
  
  updateCardsNeeded();
}

function updateCardsNeeded() {
  const blankCount = gameState.lobbyState?.currentBlackCard?.text?.length - 1 || 1;
  const selected = gameState.selectedCards.length;
  elements.cardsNeeded.textContent = `Select cards: ${selected}/${blankCount}`;
  elements.playCardsBtn.disabled = selected !== blankCount;
}

function handleCardClick(cardId) {
  const blankCount = gameState.lobbyState?.currentBlackCard?.text?.length - 1 || 1;
  const index = gameState.selectedCards.indexOf(cardId);
  
  if (index > -1) {
    // Deselect
    gameState.selectedCards.splice(index, 1);
  } else if (gameState.selectedCards.length < blankCount) {
    // Select
    gameState.selectedCards.push(cardId);
  }
  
  updateHand();
}

function updatePlayersList() {
  if (!gameState.lobbyState?.players) return;
  
  const html = gameState.lobbyState.players.map(player => {
    const isCurrentPlayer = player.id === gameState.playerId;
    const color = generatePlayerColor(player.name);
    const badges = [];
    
    if (player.isHost) badges.push('<span class="player-badge host-badge">HOST</span>');
    if (gameState.lobbyState.currentJudge === player.id) {
      badges.push('<span class="player-badge judge-badge">JUDGE</span>');
    }
    
    return `
      <div class="player-item ${player.isHost ? 'host' : ''} ${!player.isConnected ? 'disconnected' : ''}" style="animation-delay: ${Math.random() * 0.2}s">
        <div class="player-info">
          <div class="player-avatar" style="background: ${color}">${player.name.charAt(0).toUpperCase()}</div>
          <span class="player-name">${player.name}${isCurrentPlayer ? ' (You)' : ''}</span>
        </div>
        <div class="player-status">
          ${badges.join('')}
          <div class="connection-indicator ${player.isConnected ? '' : 'disconnected'}"></div>
        </div>
      </div>
    `;
  }).join('');
  
  elements.playersList.innerHTML = html;
}

function updateDecksList() {
  if (!gameState.lobbyState?.decks) return;
  
  const html = gameState.lobbyState.decks.map(deck => `
    <div class="deck-item">
      <div class="deck-info">
        <div class="deck-name">${deck.name}</div>
        <div class="deck-count">${deck.callCount} calls, ${deck.responseCount} responses</div>
      </div>
      ${gameState.isHost ? `<button class="deck-remove-btn" data-deck-code="${deck.code}">×</button>` : ''}
    </div>
  `).join('');
  
  elements.decksList.innerHTML = html;
  
  // Add remove handlers
  elements.decksList.querySelectorAll('.deck-remove-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      socket.emit('remove-deck', { deckCode: btn.dataset.deckCode });
    });
  });
}

function updateScoreboard() {
  if (!gameState.lobbyState?.players) return;
  
  const sortedPlayers = [...gameState.lobbyState.players].sort((a, b) => b.score - a.score);
  
  const html = sortedPlayers.map(player => {
    const isJudge = gameState.lobbyState.currentJudge === player.id;
    return `
      <div class="score-item ${isJudge ? 'judge' : ''}">
        <span class="score-name">${player.name}</span>
        <span class="score-value">${player.score}</span>
      </div>
    `;
  }).join('');
  
  elements.scoreboardContent.innerHTML = html;
}

function updateGameUI() {
  const state = gameState.lobbyState;
  if (!state) return;
  
  const roundLimit = gameState.settings.roundLimit;
  if (roundLimit > 0) {
    elements.roundNumber.textContent = `${state.currentRound}/${roundLimit}`;
  } else {
    elements.roundNumber.textContent = state.currentRound;
  }
  
  elements.judgeName.textContent = state.players.find(p => p.id === state.currentJudge)?.name || '---';
  gameState.isJudge = state.currentJudge === gameState.playerId;
  
  renderBlackCard(state.currentBlackCard);
  
  document.body.classList.toggle('is-judge', gameState.isJudge);
  document.body.classList.toggle('is-host', gameState.isHost);
  
  updatePlayedCardsArea();
  
  updateScoreboard();
}

function updatePlayedCardsArea() {
  const state = gameState.lobbyState;
  if (!state) return;
  
  if (state.gameState === 'judging') {
    elements.playedCardsArea.style.display = 'none';
    
    if (gameState.isJudge) {
      elements.judgePanel.classList.add('active');
      renderJudgePanel();
    } else {
      elements.judgePanel.classList.remove('active');
    }
  } else if (state.gameState === 'round_end') {
    elements.playedCardsArea.style.display = 'block';
    elements.playedCardsTitle.textContent = 'Winner selected!';
    elements.playedCardsContainer.innerHTML = '';
    
    if (state.playedCards && Array.isArray(state.playedCards)) {
      state.playedCards.forEach((cards) => {
        if (Array.isArray(cards)) {
          cards.forEach(card => {
            const wrapper = document.createElement('div');
            wrapper.innerHTML = renderWhiteCard(card, false, false);
            const cardEl = wrapper.firstElementChild;
            if (cardEl) {
              elements.playedCardsContainer.appendChild(cardEl);
            }
          });
        }
      });
    }
    elements.judgePanel.classList.remove('active');
  } else if (state.gameState === 'playing') {
    elements.playedCardsArea.style.display = 'block';
    const activePlayers = state.players.filter(p => p.id !== state.currentJudge);
    const playedCount = activePlayers.filter(p => p.hasPlayed).length;
    elements.playedCardsTitle.textContent = `${playedCount}/${activePlayers.length} players have played`;
    elements.playedCardsContainer.innerHTML = '';
    
    for (let i = 0; i < playedCount; i++) {
      const placeholder = document.createElement('div');
      placeholder.className = 'white-card';
      placeholder.innerHTML = '<div class="white-card-text">?</div>';
      elements.playedCardsContainer.appendChild(placeholder);
    }
    elements.judgePanel.classList.remove('active');
  }
}

function renderJudgePanel() {
  const state = gameState.lobbyState;
  if (!state?.playedCards) return;
  
  const shuffledCards = [...state.playedCards].sort(() => Math.random() - 0.5);
  
  elements.judgeCardsContainer.innerHTML = '';
  
  shuffledCards.forEach(cards => {
    if (!Array.isArray(cards)) return;
    const cardGroup = document.createElement('div');
    cardGroup.className = 'judge-card-group';
    cardGroup.dataset.cardIds = cards.map(c => c.id).join(',');
    
    cards.forEach(card => {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = renderWhiteCard(card, false, false);
      const cardEl = wrapper.firstElementChild;
      if (cardEl) {
        cardEl.addEventListener('click', () => {
          socket.emit('select-winner', { cardIds: cards.map(c => c.id) });
        });
        cardGroup.appendChild(cardEl);
      }
    });
    
    elements.judgeCardsContainer.appendChild(cardGroup);
  });
}

function showRoundWinner(data) {
  elements.winnerAnnouncement.textContent = '🎉 Winner! 🎉';
  elements.winnerName.textContent = `${data.winner.name} +1 point!`;
  
  elements.winningCards.innerHTML = '';
  data.cards.forEach(card => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = renderWhiteCard(card, false, false);
    const cardEl = wrapper.firstElementChild;
    if (cardEl) {
      cardEl.classList.add('winner');
      elements.winningCards.appendChild(cardEl);
    }
  });
  
  elements.roundEndOverlay.classList.add('active');
  createConfetti();
}

function showGameOver(data) {
  // Show final scores
  const sortedPlayers = [...data.lobbyState.players].sort((a, b) => b.score - a.score);
  const winner = sortedPlayers[0];
  
  elements.finalScores.innerHTML = sortedPlayers.map((player, index) => `
    <div class="final-score-card ${index === 0 ? 'winner' : ''}">
      <div>${player.name}</div>
      <div style="font-size: 1.5rem; font-weight: 700;">${player.score}</div>
    </div>
  `).join('');
  
  elements.gameWinner.textContent = `${winner.name} wins!`;
  elements.gameOverOverlay.classList.add('active');
  createConfetti(50);
}

function createConfetti(count = 30) {
  const colors = ['#fff', '#888', '#44ff44', '#ff4444', '#ffaa00'];
  
  for (let i = 0; i < count; i++) {
    const confetti = document.createElement('div');
    confetti.className = 'confetti';
    confetti.style.left = Math.random() * 100 + 'vw';
    confetti.style.background = colors[Math.floor(Math.random() * colors.length)];
    confetti.style.animationDelay = Math.random() * 2 + 's';
    confetti.style.animationDuration = (2 + Math.random() * 2) + 's';
    document.body.appendChild(confetti);
    
    setTimeout(() => confetti.remove(), 5000);
  }
}

function updateTimer(data) {
  elements.timerValue.textContent = data.timeLeft;
  elements.timerDisplay.classList.toggle('warning', data.timeLeft <= 10);
  
  if (data.timeLeft <= 5) {
    // Shake animation
    elements.timerDisplay.style.animation = 'shake 0.5s ease';
    setTimeout(() => {
      elements.timerDisplay.style.animation = '';
    }, 500);
  }
}

// Load saved username
function loadSavedData() {
  const savedName = localStorage.getItem('cah_username');
  if (savedName) {
    elements.usernameInput.value = savedName;
  }
  
  // Check if joining via URL
  const path = window.location.pathname.slice(1);
  if (path && path.length === 4) {
    elements.lobbyCodeInput.value = path.toUpperCase();
  }
}

// Event Listeners

// Menu events
elements.createLobbyBtn.addEventListener('click', () => {
  const username = elements.usernameInput.value.trim();
  if (!username) {
    showToast('Please enter your name', 'error');
    elements.usernameInput.focus();
    return;
  }
  
  localStorage.setItem('cah_username', username);
  showLoading(true);
  socket.emit('create-lobby', { playerName: username });
});

elements.joinLobbyBtn.addEventListener('click', () => {
  const username = elements.usernameInput.value.trim();
  const lobbyCode = elements.lobbyCodeInput.value.trim().toUpperCase();
  
  if (!username) {
    showToast('Please enter your name', 'error');
    elements.usernameInput.focus();
    return;
  }
  
  if (!lobbyCode || lobbyCode.length !== 4) {
    showToast('Please enter a valid lobby code', 'error');
    elements.lobbyCodeInput.focus();
    return;
  }
  
  localStorage.setItem('cah_username', username);
  showLoading(true);
  socket.emit('join-lobby', { lobbyCode, playerName: username });
});

// Lobby events
elements.copyLinkBtn.addEventListener('click', () => {
  const link = `${window.location.origin}/${gameState.lobbyCode}`;
  copyToClipboard(link);
});

elements.addDeckBtn.addEventListener('click', () => {
  const deckCode = elements.deckCodeInput.value.trim();
  if (!deckCode) {
    showToast('Please enter a deck code', 'error');
    return;
  }
  
  showLoading(true);
  socket.emit('add-deck', { deckCode });
  elements.deckCodeInput.value = '';
});

elements.startGameBtn.addEventListener('click', () => {
  socket.emit('start-game');
});

// Settings events
elements.settingsBtn.addEventListener('click', () => {
  elements.settingRoundTime.value = gameState.settings.roundTime;
  elements.settingJudgeTime.value = gameState.settings.judgeTime;
  elements.settingScoreLimit.value = gameState.settings.scoreLimit;
  elements.settingRoundLimit.value = gameState.settings.roundLimit;
  elements.settingHandSize.value = gameState.settings.handSize;
  elements.settingsModal.classList.add('active');
});

elements.gameSettingsBtn.addEventListener('click', () => {
  elements.settingRoundTime.value = gameState.settings.roundTime;
  elements.settingJudgeTime.value = gameState.settings.judgeTime;
  elements.settingScoreLimit.value = gameState.settings.scoreLimit;
  elements.settingRoundLimit.value = gameState.settings.roundLimit;
  elements.settingHandSize.value = gameState.settings.handSize;
  elements.settingsModal.classList.add('active');
});

elements.closeSettings.addEventListener('click', () => {
  elements.settingsModal.classList.remove('active');
});

elements.saveSettingsBtn.addEventListener('click', () => {
  const settings = {
    roundTime: parseInt(elements.settingRoundTime.value),
    judgeTime: parseInt(elements.settingJudgeTime.value),
    scoreLimit: parseInt(elements.settingScoreLimit.value),
    roundLimit: parseInt(elements.settingRoundLimit.value),
    handSize: parseInt(elements.settingHandSize.value)
  };
  
  socket.emit('update-settings', settings);
  elements.settingsModal.classList.remove('active');
  showToast('Settings saved!', 'success');
});

// Game events
elements.clearSelectionBtn.addEventListener('click', () => {
  gameState.selectedCards = [];
  updateHand();
});

elements.playCardsBtn.addEventListener('click', () => {
  if (gameState.selectedCards.length > 0) {
    socket.emit('play-cards', { cardIds: gameState.selectedCards });
    gameState.selectedCards = [];
  }
});

elements.nextRoundBtn.addEventListener('click', () => {
  socket.emit('start-next-round');
});

elements.playAgainBtn.addEventListener('click', () => {
  socket.emit('start-next-round');
});

elements.leaveGameBtn.addEventListener('click', () => {
  if (confirm('Are you sure you want to leave the game?')) {
    window.location.href = '/';
  }
});

elements.scoreboardToggle.addEventListener('click', () => {
  elements.scoreboard.classList.toggle('collapsed');
});

// Close modal on overlay click
elements.settingsModal.addEventListener('click', (e) => {
  if (e.target === elements.settingsModal) {
    elements.settingsModal.classList.remove('active');
  }
});

// Enter key handlers
elements.usernameInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    elements.createLobbyBtn.click();
  }
});

elements.lobbyCodeInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    elements.joinLobbyBtn.click();
  }
});

elements.deckCodeInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    elements.addDeckBtn.click();
  }
});

// Socket.io Event Handlers

socket.on('connect', () => {
  console.log('Connected to server');
  
  // Check for saved session
  const savedPlayerId = localStorage.getItem('cah_playerId');
  const savedLobbyCode = localStorage.getItem('cah_lobbyCode');
  
  if (savedPlayerId && savedLobbyCode) {
    socket.emit('rejoin-lobby', { 
      lobbyCode: savedLobbyCode, 
      playerId: savedPlayerId 
    });
  }
});

socket.on('disconnect', () => {
  showToast('Disconnected from server. Reconnecting...', 'error');
});

socket.on('error', (data) => {
  showLoading(false);
  showToast(data.message, 'error');
});

socket.on('lobby-created', (data) => {
  showLoading(false);
  gameState.lobbyCode = data.lobbyCode;
  gameState.playerId = data.playerId;
  gameState.isHost = data.isHost;
  gameState.lobbyState = data.lobbyState;
  
  // Save session
  localStorage.setItem('cah_playerId', data.playerId);
  localStorage.setItem('cah_lobbyCode', data.lobbyCode);
  
  // Update UI
  elements.lobbyCodeText.textContent = data.lobbyCode;
  document.body.classList.add('is-host');
  
  updatePlayersList();
  updateDecksList();
  
  // Update URL
  window.history.pushState({}, '', `/${data.lobbyCode}`);
  
  showScreen('lobby');
  showToast('Lobby created! Share the code with friends.', 'success');
});

socket.on('lobby-joined', (data) => {
  showLoading(false);
  gameState.lobbyCode = data.lobbyCode;
  gameState.playerId = data.playerId;
  gameState.isHost = data.isHost;
  gameState.lobbyState = data.lobbyState;
  gameState.hand = data.hand || [];
  
  // Save session
  localStorage.setItem('cah_playerId', data.playerId);
  localStorage.setItem('cah_lobbyCode', data.lobbyCode);
  
  // Update UI
  elements.lobbyCodeText.textContent = data.lobbyCode;
  document.body.classList.toggle('is-host', data.isHost);
  
  updatePlayersList();
  updateDecksList();
  updateHand();
  
  // Update URL
  window.history.pushState({}, '', `/${data.lobbyCode}`);
  
  // Check game state
  if (data.lobbyState.gameState !== 'lobby') {
    showScreen('game');
    updateGameUI();
  } else {
    showScreen('lobby');
  }
  
  showToast('Joined lobby!', 'success');
});

socket.on('lobby-updated', (data) => {
  gameState.lobbyState = data;
  updatePlayersList();
  updateDecksList();
  
  if (screens.game.classList.contains('active')) {
    updateGameUI();
  }
});

socket.on('deck-added', (data) => {
  showLoading(false);
  showToast(`Deck "${data.name}" added!`, 'success');
  createConfetti(10);
});

socket.on('deck-removed', (data) => {
  showToast('Deck removed', 'success');
});

socket.on('settings-updated', (data) => {
  gameState.settings = data.settings || data;
  if (data.changes && data.changes.length > 0) {
    const msg = data.midRound 
      ? `Settings changed: ${data.changes.join(', ')}`
      : 'Settings updated!';
    showToast(msg, 'warning');
  } else {
    showToast('Settings updated!', 'success');
  }
});

socket.on('game-started', (data) => {
  gameState.lobbyState = data;
  showScreen('game');
  updateGameUI();
  showToast('Game started!', 'success');
  createConfetti(15);
});

socket.on('hand-updated', (hand) => {
  gameState.hand = hand;
  gameState.selectedCards = [];
  updateHand();
});

socket.on('cards-played', (data) => {
  showToast('Cards played!', 'success');
  document.body.classList.add('has-played');
});

socket.on('judging-phase', (data) => {
  gameState.lobbyState = data;
  document.body.classList.remove('has-played');
  updateGameUI();
  showToast('Judging time!', 'warning');
});

socket.on('round-skipped', (data) => {
  showToast(data.message, 'warning');
});

socket.on('round-winner', (data) => {
  gameState.lobbyState = { ...gameState.lobbyState, gameState: 'round_end' };
  elements.judgePanel.classList.remove('active');
  showRoundWinner(data);
});

socket.on('new-round', (data) => {
  gameState.lobbyState = data;
  gameState.selectedCards = [];
  document.body.classList.remove('has-played');
  elements.roundEndOverlay.classList.remove('active');
  elements.judgePanel.classList.remove('active');
  updateGameUI();
  updateHand();
  showToast(`Round ${data.currentRound}!`, 'success');
});

socket.on('game-over', (data) => {
  gameState.lobbyState = data.lobbyState;
  showGameOver(data);
});

socket.on('game-reset', (data) => {
  gameState.lobbyState = data;
  elements.roundEndOverlay.classList.remove('active');
  elements.gameOverOverlay.classList.remove('active');
  elements.judgePanel.classList.remove('active');
  showScreen('lobby');
  updatePlayersList();
  updateDecksList();
  showToast('Game reset. Ready for a new game!', 'success');
});

socket.on('timer-update', (data) => {
  updateTimer(data);
});

socket.on('lobby-info', (data) => {
  // This could be used to show lobby info before joining
});

// Initialize
loadSavedData();
