'use strict';

// Entry serverless para a Vercel: exporta o app Express (src/server.js).
// Rewrites em vercel.json mandam todas as rotas para cá.
module.exports = require('../src/server');
