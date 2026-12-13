const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

// Configura CORS para permitir conexões do seu site
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Estrutura em memória: rooms[game_id][sessionid] = { owner, room_name, player_name, password, max_players, players: {} }
const rooms = {};

app.get('/', (req, res) => {
  res.json({
    status: 'online',
    service: 'EmulatorJS Netplay Signaling Server',
    activeGames: Object.keys(rooms).length
  });
});

io.on('connection', (socket) => {
  let currentGameId = null;
  let currentSessionId = null;

  // Listar salas disponíveis para o game_id atual
  socket.on('get-open-rooms', (data, callback) => {
    const gameId = String(data?.game_id || '');
    const openRooms = {};

    if (rooms[gameId]) {
      for (const [sessionId, room] of Object.entries(rooms[gameId])) {
        const currentCount = Object.keys(room.players).length;
        if (currentCount < room.max_players) {
          openRooms[sessionId] = {
            room_name: room.room_name,
            player_name: room.player_name,
            hasPassword: Boolean(room.password),
            current: currentCount,
            max: room.max_players
          };
        }
      }
    }

    if (typeof callback === 'function') {
      callback(openRooms);
    }
  });

  // Criar uma nova sala multiplayer
  socket.on('open-room', (data, callback) => {
    const gameId = String(data?.extra?.game_id || '');
    const sessionId = String(data?.extra?.sessionid || socket.id);

    if (!gameId) {
      if (typeof callback === 'function') callback('game_id inválido.');
      return;
    }

    if (!rooms[gameId]) {
      rooms[gameId] = {};
    }

    if (rooms[gameId][sessionId]) {
      if (typeof callback === 'function') callback('Já existe uma sala com este ID.');
      return;
    }

    currentGameId = gameId;
    currentSessionId = sessionId;

    rooms[gameId][sessionId] = {
      owner: socket.id,
      room_name: data?.extra?.room_name || 'Sala Multiplayer',
      player_name: data?.extra?.player_name || 'Jogador 1',
      password: data?.password || '',
      max_players: Number(data?.maxPlayers || 4),
      players: {
        [socket.id]: {
          name: data?.extra?.player_name || 'Jogador 1',
          userid: data?.extra?.userid || socket.id
        }
      }
    };

    socket.join(`${gameId}:${sessionId}`);

    if (typeof callback === 'function') {
      callback(null);
    }
  });

  // Entrar em uma sala existente
  socket.on('join-room', (data, callback) => {
    const gameId = String(data?.extra?.game_id || '');
    const sessionId = String(data?.extra?.sessionid || '');
    const room = rooms[gameId]?.[sessionId];

    if (!room) {
      if (typeof callback === 'function') callback('Sala não encontrada ou já encerrada.');
      return;
    }

    if (room.password && room.password !== (data?.password || '')) {
      if (typeof callback === 'function') callback('Senha incorreta.');
      return;
    }

    const currentCount = Object.keys(room.players).length;
    if (currentCount >= room.max_players) {
      if (typeof callback === 'function') callback('A sala está cheia.');
      return;
    }

    currentGameId = gameId;
    currentSessionId = sessionId;

    room.players[socket.id] = {
      name: data?.extra?.player_name || `Jogador ${currentCount + 1}`,
      userid: data?.extra?.userid || socket.id
    };

    socket.join(`${gameId}:${sessionId}`);

    // Notifica os membros da sala sobre o novo jogador
    io.to(`${gameId}:${sessionId}`).emit('users-updated', room.players);

    if (typeof callback === 'function') {
      callback(null, room.players);
    }
  });

  // Troca de mensagens de sinalização WebRTC (SDP Offer/Answer e ICE Candidates)
  socket.on('data-message', (data) => {
    if (!currentGameId || !currentSessionId) return;
    if (data?.target) {
      io.to(data.target).emit('data-message', {
        sender: socket.id,
        message: data.message
      });
    } else {
      socket.to(`${currentGameId}:${currentSessionId}`).emit('data-message', {
        sender: socket.id,
        message: data.message
      });
    }
  });

  // Sair ou desconectar da sala
  const leaveCurrentRoom = () => {
    if (!currentGameId || !currentSessionId) return;
    const room = rooms[currentGameId]?.[currentSessionId];
    if (!room) return;

    delete room.players[socket.id];
    socket.leave(`${currentGameId}:${currentSessionId}`);

    if (room.owner === socket.id || Object.keys(room.players).length === 0) {
      io.to(`${currentGameId}:${currentSessionId}`).emit('room-closed');
      delete rooms[currentGameId][currentSessionId];
      if (Object.keys(rooms[currentGameId]).length === 0) {
        delete rooms[currentGameId];
      }
    } else {
      io.to(`${currentGameId}:${currentSessionId}`).emit('users-updated', room.players);
    }

    currentGameId = null;
    currentSessionId = null;
  };

  socket.on('leave-room', leaveCurrentRoom);
  socket.on('disconnect', leaveCurrentRoom);
});

server.listen(PORT, () => {
  console.log(`Servidor Netplay rodando na porta ${PORT}`);
});
