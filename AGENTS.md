# Cards Against Humanity Online - Agent Instructions

## Project Overview

A real-time multiplayer Cards Against Humanity web application built with:
- **Backend**: Node.js, Express, Socket.io
- **Frontend**: Vanilla JavaScript, HTML5, CSS3
- **No build tools** - served directly via Express static files

## Commands

### Development
```bash
npm start          # Start the server on port 3000
npm run dev        # Same as start (no dev-specific config)
```

### Testing
No test framework configured. If adding tests:
```bash
npm test                    # Run all tests
npm test -- path/to/test.js # Run single test file
```

### Linting
No linter configured. Recommended:
```bash
npm run lint           # Lint all files
npm run lint -- --fix  # Auto-fix issues
```

## Project Structure

```
/
├── server.js           # Main Express + Socket.io server
├── package.json        # Dependencies and scripts
├── public/
│   ├── index.html      # Single-page application HTML
│   ├── css/style.css   # All styles (CSS variables, animations)
│   └── js/app.js       # Frontend logic (Socket.io client)
```

## Code Style Guidelines

### Backend (server.js)

**Imports**
```javascript
// Node built-ins first
const express = require('express');
const http = require('http');
const path = require('path');

// Third-party packages second
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');
```

**Naming Conventions**
- `UPPER_SNAKE_CASE` for constants: `GAME_STATES`, `DEFAULT_SETTINGS`
- `camelCase` for variables, functions, methods: `generateLobbyCode()`, `startRoundTimer()`
- `PascalCase` for classes: `Lobby`
- Descriptive socket event names: `'create-lobby'`, `'join-lobby'`, `'play-cards'`

**Error Handling**
```javascript
socket.on('some-event', (data) => {
  if (!data.required) {
    socket.emit('error', { message: 'Required field missing' });
    return;
  }
  try {
    const result = await someAsyncOperation();
    io.to(lobby.code).emit('success-event', result);
  } catch (error) {
    socket.emit('error', { message: 'Operation failed' });
  }
});
```

### Frontend (public/js/app.js)

**State Management**
```javascript
let gameState = {
  lobbyCode: null,
  playerId: null,
  isHost: false,
  isJudge: false,
  hand: [],
  selectedCards: [],
  lobbyState: null
};
```

**DOM References**
```javascript
const elements = {
  usernameInput: document.getElementById('username-input'),
  playersList: document.getElementById('players-list'),
  // Grouped by screen/feature
};
```

**HTML Generation**
```javascript
// No leading/trailing whitespace in template literals
function renderWhiteCard(card, isSelected) {
  return `<div class="white-card ${isSelected ? 'selected' : ''}" data-card-id="${card.id}"><div class="white-card-text">${card.text}</div></div>`;
}

// Use wrapper + firstElementChild (NOT firstChild - text node issue)
const wrapper = document.createElement('div');
wrapper.innerHTML = renderWhiteCard(card, false);
container.appendChild(wrapper.firstElementChild);
```

### CSS (public/css/style.css)

**Organization**
1. CSS Variables (`:root`)
2. Reset/Base styles
3. Utility classes
4. Component styles
5. Animations (`@keyframes`)
6. Responsive breakpoints

**Naming Conventions**
- kebab-case for classes: `.player-item`, `.judge-panel`
- BEM-like modifiers: `.player-item.host`, `.white-card.selected`

## Socket.io Event Reference

### Client -> Server
- `create-lobby` - `{ playerName: string }`
- `join-lobby` - `{ lobbyCode: string, playerName: string }`
- `rejoin-lobby` - `{ lobbyCode: string, playerId: string }`
- `add-deck` - `{ deckCode: string }` (host only)
- `remove-deck` - `{ deckCode: string }` (host only)
- `update-settings` - `{ roundTime?, judgeTime?, scoreLimit?, roundLimit?, handSize? }` (host only)
- `start-game` - (host only)
- `play-cards` - `{ cardIds: string[] }`
- `select-winner` - `{ cardIds: string[] }` (judge only)

### Server -> Client
- `error` - `{ message: string }`
- `lobby-created` / `lobby-joined` / `lobby-updated`
- `game-started` / `new-round` / `game-over` / `game-reset`
- `hand-updated` - `Card[]`
- `judging-phase` / `round-winner`
- `timer-update` - `{ type, timeLeft }`
- `settings-updated` - `{ settings: object, changes: string[], midRound: boolean }`

## Common Patterns

### Adding a socket event
1. Add handler in `server.js` inside `io.on('connection', ...)`
2. Validate input and check permissions
3. Emit response to client(s)
4. Add frontend listener: `socket.on('event-name', handler)`

### Adding game state
1. Add to `GAME_STATES` constant
2. Handle transition in `Lobby` class
3. Update `getPublicState()` 
4. Add frontend rendering in `updateGameUI()`

### Browser Compatibility
- `navigator.clipboard` requires HTTPS - provide fallback
- Use `firstElementChild` not `firstChild` for DOM from template strings
