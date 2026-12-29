// ==UserScript==
// @name         Knightmare
// @namespace    knightmare
// @version      0.14.0
// @description  Chess.com QoL sidebar, evaluation bar, 7-piece tablebase, move suggestions, threat overlay and Elo-targeted humanized auto-play. Alt+H toggles, Space plays the proposed move.
// @match        https://www.chess.com/*
// @run-at       document-end
// @noframes
// @resource     stockfish https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-lite-single.js
// @resource     stockfish-wasm https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-lite-single.wasm
// @connect      unpkg.com
// @connect      tablebase.lichess.ovh
// @grant        GM_getResourceText
// @grant        GM_getResourceURL
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// ==/UserScript==
