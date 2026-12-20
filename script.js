"use strict";

const ROW_HEIGHT = 28;
const OVERSCAN = 6;
const MAX_DOM_ROWS = 60;
const INITIAL_LOGS = 50000;
const STREAM_RATE = 25;
const MAX_LOGS = 200000;

const viewport = document.getElementById("viewport");
const spacer = document.getElementById("spacer");
const rowsContainer = document.getElementById("rows");
const emptyState = document.getElementById("emptyState");
const totalLogsEl = document.getElementById("totalLogs");
const filteredCountEl = document.getElementById("filteredCount");
const domNodesEl = document.getElementById("domNodes");
const streamStatusEl = document.getElementById("streamStatus");
const pauseBtn = document.getElementById("pauseBtn");
const jumpLatestBtn = document.getElementById("jumpLatestBtn");
const searchInput = document.getElementById("searchInput");
const regexToggle = document.getElementById("regexToggle");
const searchError = document.getElementById("searchError");
const matchCountEl = document.getElementById("matchCount");
const prevMatchBtn = document.getElementById("prevMatchBtn");
const nextMatchBtn = document.getElementById("nextMatchBtn");
const levelFilters = document.getElementById("levelFilters");
const sparkline = document.getElementById("sparkline");
const sparkCtx = sparkline.getContext("2d");

let logs = [];
let filteredLogs = [];
let matchIndices = [];
let matchCursor = -1;
let activeLevels = new Set(["INFO", "WARN", "ERROR", "DEBUG"]);
let levelCounts = { INFO: 0, WARN: 0, ERROR: 0, DEBUG: 0 };

let searchQuery = "";
let searchRegex = null;
let searchInvalid = false;

let isPinnedToBottom = true;
let programmaticScrollTop = null;
let lastScrollTop = 0;
let renderScheduled = false;
let forceRowRender = true;

let stopStream = null;
let streamPaused = false;
let pendingLogs = [];
let errorsThisSecond = 0;
const errorBuckets = new Array(30).fill(0);

const rowPool = [];

function formatTime(timestamp) {
  const date = new Date(timestamp);
  const pad = function (n, size) { return String(n).padStart(size || 2, "0"); };
  return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" +
    pad(date.getSeconds()) + "." + pad(date.getMilliseconds(), 3);
}

function getVisibleRange(scrollTop, viewportHeight, rowHeight, totalCount, overscan) {
  const visibleCount = Math.min(
    MAX_DOM_ROWS,
    Math.ceil(viewportHeight / rowHeight) + overscan * 2
  );
  let start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  start = Math.min(start, Math.max(0, totalCount - visibleCount));
  const end = Math.min(totalCount, start + visibleCount);
  return { start: start, end: end, offsetY: start * rowHeight };
}

function createRowElement() {
  const row = document.createElement("div");
  row.className = "log-row";
  ["index", "time", "level", "service", "message"].forEach(function (name) {
    const span = document.createElement("span");
    span.className = name;
    row.appendChild(span);
  });
  row._renderKey = "";
  return row;
}

function ensurePool(size) {
  const target = Math.min(size, MAX_DOM_ROWS);
  while (rowPool.length < target) {
    const row = createRowElement();
    rowsContainer.appendChild(row);
    rowPool.push(row);
  }
}

function compileSearch() {
  searchInvalid = false;
  searchRegex = null;
  searchError.textContent = "";
  if (!searchQuery) return;
  if (regexToggle.checked) {
    try {
      searchRegex = new RegExp(searchQuery, "gi");
    } catch (error) {
      searchInvalid = true;
      searchError.textContent = "Invalid regex: " + error.message;
    }
  }
}

function logMatchesSearch(log) {
  if (!searchQuery || searchInvalid) return false;
  if (searchRegex) {
    searchRegex.lastIndex = 0;
    return searchRegex.test(log.searchText);
  }
  return log.searchText.includes(searchQuery.toLowerCase());
}

function rebuildFilteredAndMatches() {
  filteredLogs = logs.filter(function (log) { return activeLevels.has(log.level); });
  matchIndices = [];
  if (searchQuery && !searchInvalid) {
    filteredLogs.forEach(function (log, index) {
      if (logMatchesSearch(log)) matchIndices.push(index);
    });
  }
  matchCursor = -1;
  forceRowRender = true;
  updateSpacer();
  updateStats();
}

function updateSpacer() {
  spacer.style.height = (filteredLogs.length * ROW_HEIGHT) + "px";
  emptyState.hidden = filteredLogs.length !== 0;
}

function updateStats() {
  totalLogsEl.textContent = logs.length.toLocaleString("en-IN");
  filteredCountEl.textContent = filteredLogs.length.toLocaleString("en-IN");
  domNodesEl.textContent = document.querySelectorAll(".log-row").length;
  matchCountEl.textContent = searchInvalid
    ? "Invalid regex"
    : matchIndices.length.toLocaleString("en-IN") + " matches" +
      (matchCursor >= 0 ? " (" + (matchCursor + 1) + " of " + matchIndices.length + ")" : "");
  levelFilters.querySelectorAll(".level-btn").forEach(function (btn) {
    btn.textContent = btn.dataset.level + " (" +
      levelCounts[btn.dataset.level].toLocaleString("en-IN") + ")";
  });
}

function appendHighlightedMessage(span, message) {
  span.textContent = "";
  if (!searchQuery || searchInvalid) {
    span.textContent = message;
    return;
  }
  const fragment = document.createDocumentFragment();
  let cursor = 0;
  let guard = 0;

  if (searchRegex) {
    searchRegex.lastIndex = 0;
    let match;
    while ((match = searchRegex.exec(message)) !== null && guard < 20) {
      if (match.index > cursor) {
        fragment.appendChild(document.createTextNode(message.slice(cursor, match.index)));
      }
      const mark = document.createElement("mark");
      mark.textContent = match[0];
      fragment.appendChild(mark);
      cursor = match.index + Math.max(match[0].length, 1);
      if (match[0].length === 0) searchRegex.lastIndex++;
      guard++;
    }
  } else {
    const lowerMessage = message.toLowerCase();
    const lowerQuery = searchQuery.toLowerCase();
    let found = lowerMessage.indexOf(lowerQuery, cursor);
    while (found !== -1 && guard < 20) {
      if (found > cursor) {
        fragment.appendChild(document.createTextNode(message.slice(cursor, found)));
      }
      const mark = document.createElement("mark");
      mark.textContent = message.slice(found, found + lowerQuery.length);
      fragment.appendChild(mark);
      cursor = found + lowerQuery.length;
      found = lowerMessage.indexOf(lowerQuery, cursor);
      guard++;
    }
  }

  if (cursor < message.length) {
    fragment.appendChild(document.createTextNode(message.slice(cursor)));
  }
  if (cursor === 0) {
    span.textContent = message;
  } else {
    span.appendChild(fragment);
  }
}

function updateRow(row, log, filteredIndex) {
  const isCurrentMatch = matchCursor >= 0 && matchIndices[matchCursor] === filteredIndex;
  const renderKey = log.id + "|" + searchQuery + "|" + regexToggle.checked + "|" + isCurrentMatch;
  if (!forceRowRender && row._renderKey === renderKey) return;
  row._renderKey = renderKey;
  row.className = "log-row level-" + log.level + (isCurrentMatch ? " current-match" : "");
  row.children[0].textContent = "#" + log.id;
  row.children[1].textContent = formatTime(log.timestamp);
  row.children[2].textContent = log.level;
  row.children[3].textContent = log.service;
  appendHighlightedMessage(row.children[4], log.message);
}

function render() {
  renderScheduled = false;
  const range = getVisibleRange(
    viewport.scrollTop,
    viewport.clientHeight,
    ROW_HEIGHT,
    filteredLogs.length,
    OVERSCAN
  );
  ensurePool(range.end - range.start);
  rowsContainer.style.transform = "translateY(" + range.offsetY + "px)";

  rowPool.forEach(function (row, i) {
    const filteredIndex = range.start + i;
    if (filteredIndex >= range.end) {
      row.style.display = "none";
      row._renderKey = "";
      return;
    }
    row.style.display = "grid";
    updateRow(row, filteredLogs[filteredIndex], filteredIndex);
  });

  forceRowRender = false;
  updateStats();
}

function scheduleRender() {
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(render);
}

function setScrollTop(value) {
  const maxScroll = Math.max(0, spacer.offsetHeight - viewport.clientHeight);
  const target = Math.min(Math.max(0, value), maxScroll);
  programmaticScrollTop = target;
  viewport.scrollTop = target;
  lastScrollTop = target;
  scheduleRender();
}

function scrollToBottom() {
  updateSpacer();
  setScrollTop(spacer.offsetHeight);
  isPinnedToBottom = true;
  jumpLatestBtn.hidden = true;
}

function distanceFromBottom() {
  return spacer.offsetHeight - viewport.scrollTop - viewport.clientHeight;
}

viewport.addEventListener("scroll", function () {
  const scrollTop = viewport.scrollTop;
  const isProgrammatic = programmaticScrollTop !== null &&
    Math.abs(scrollTop - programmaticScrollTop) < 2;

  if (isProgrammatic) {
    programmaticScrollTop = null;
  } else {
    if (distanceFromBottom() <= ROW_HEIGHT * 2) {
      isPinnedToBottom = true;
    } else if (scrollTop < lastScrollTop - 1) {
      isPinnedToBottom = false;
    }
    jumpLatestBtn.hidden = isPinnedToBottom;
  }

  lastScrollTop = scrollTop;
  scheduleRender();
}, { passive: true });

jumpLatestBtn.addEventListener("click", scrollToBottom);

function trimOldLogsIfNeeded() {
  if (logs.length <= MAX_LOGS) return;
  const removed = logs.splice(0, 10000);
  removed.forEach(function (log) { levelCounts[log.level]--; });
  rebuildFilteredAndMatches();
  if (!isPinnedToBottom) {
    setScrollTop(Math.max(0, viewport.scrollTop - removed.length * ROW_HEIGHT));
  }
}

function flushPendingLogs() {
  if (pendingLogs.length === 0) return;
  const batch = pendingLogs;
  pendingLogs = [];

  batch.forEach(function (log) {
    logs.push(log);
    levelCounts[log.level]++;
    if (log.level === "ERROR") errorsThisSecond++;
    if (activeLevels.has(log.level)) {
      filteredLogs.push(log);
      if (searchQuery && !searchInvalid && logMatchesSearch(log)) {
        matchIndices.push(filteredLogs.length - 1);
      }
    }
  });

  trimOldLogsIfNeeded();
  updateSpacer();

  if (isPinnedToBottom) {
    scrollToBottom();
  } else {
    scheduleRender();
    updateStats();
  }
}

function startStreaming() {
  stopStream = window.LogGenerator.startStream(function (log) {
    pendingLogs.push(log);
  }, STREAM_RATE, logs.length ? logs[logs.length - 1].id + 1 : 1);
  streamPaused = false;
  streamStatusEl.textContent = "Live - 25/sec";
  pauseBtn.textContent = "Pause Stream";
}

function pauseStreaming() {
  if (stopStream) stopStream();
  stopStream = null;
  flushPendingLogs();
  streamPaused = true;
  streamStatusEl.textContent = "Paused";
  pauseBtn.textContent = "Resume Stream";
}

pauseBtn.addEventListener("click", function () {
  if (streamPaused) startStreaming();
  else pauseStreaming();
});

setInterval(flushPendingLogs, 200);

levelFilters.addEventListener("click", function (event) {
  const btn = event.target.closest(".level-btn");
  if (!btn) return;
  const level = btn.dataset.level;
  if (activeLevels.has(level)) activeLevels.delete(level);
  else activeLevels.add(level);
  btn.classList.toggle("active", activeLevels.has(level));
  rebuildFilteredAndMatches();
  if (isPinnedToBottom) scrollToBottom();
  else {
    setScrollTop(0);
    isPinnedToBottom = false;
    jumpLatestBtn.hidden = filteredLogs.length === 0;
  }
  scheduleRender();
});

let searchTimer = null;
function applySearch() {
  searchQuery = searchInput.value.trim();
  compileSearch();
  matchIndices = [];
  if (searchQuery && !searchInvalid) {
    filteredLogs.forEach(function (log, index) {
      if (logMatchesSearch(log)) matchIndices.push(index);
    });
  }
  matchCursor = -1;
  forceRowRender = true;
  scheduleRender();
  updateStats();
}

searchInput.addEventListener("input", function () {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(applySearch, 120);
});

regexToggle.addEventListener("change", applySearch);

function jumpToMatch(direction) {
  if (matchIndices.length === 0) return;
  matchCursor = matchCursor === -1
    ? (direction > 0 ? 0 : matchIndices.length - 1)
    : (matchCursor + direction + matchIndices.length) % matchIndices.length;

  const filteredIndex = matchIndices[matchCursor];
  const targetScrollTop = filteredIndex * ROW_HEIGHT -
    viewport.clientHeight / 2 + ROW_HEIGHT / 2;
  isPinnedToBottom = false;
  jumpLatestBtn.hidden = false;
  forceRowRender = true;
  setScrollTop(targetScrollTop);
  updateStats();
}

nextMatchBtn.addEventListener("click", function () { jumpToMatch(1); });
prevMatchBtn.addEventListener("click", function () { jumpToMatch(-1); });

searchInput.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    event.preventDefault();
    clearTimeout(searchTimer);
    applySearch();
    jumpToMatch(event.shiftKey ? -1 : 1);
  }
});

function drawSparkline() {
  const width = sparkline.width;
  const height = sparkline.height;
  const max = Math.max(4, Math.max.apply(null, errorBuckets));
  sparkCtx.clearRect(0, 0, width, height);
  sparkCtx.beginPath();
  errorBuckets.forEach(function (value, i) {
    const x = i / (errorBuckets.length - 1) * (width - 6) + 3;
    const y = height - 4 - (value / max) * (height - 10);
    if (i === 0) sparkCtx.moveTo(x, y);
    else sparkCtx.lineTo(x, y);
  });
  sparkCtx.lineWidth = 2;
  sparkCtx.strokeStyle = "#ff4b3e";
  sparkCtx.stroke();
  sparkCtx.lineTo(width - 3, height - 3);
  sparkCtx.lineTo(3, height - 3);
  sparkCtx.closePath();
  sparkCtx.fillStyle = "rgba(255, 75, 62, 0.18)";
  sparkCtx.fill();
}

setInterval(function () {
  errorBuckets.shift();
  errorBuckets.push(errorsThisSecond);
  errorsThisSecond = 0;
  drawSparkline();
}, 1000);

window.addEventListener("resize", scheduleRender);

function init() {
  logs = window.LogGenerator.createInitialLogs(INITIAL_LOGS);
  logs.forEach(function (log) { levelCounts[log.level]++; });
  rebuildFilteredAndMatches();
  render();
  scrollToBottom();
  drawSparkline();
  startStreaming();
}

init();