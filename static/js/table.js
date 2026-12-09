const SUIT_GLYPH = { S: '♠', C: '♣', D: '♦', H: '♥', NT: 'NT' };

// NOTE: SEATS, TEAM_OF, CLOCKWISE, BID_VALUES mirror backend constants in rooms.py / scoring.py.
// If game rules change, update both sides.
const SEATS = ['N', 'E', 'S', 'W'];
const CLOCKWISE = ['N', 'E', 'S', 'W'];

function positions(mySeat) {
  // Given the viewer's compass seat, return which compass seat sits
  // at each visual position: bottom (viewer), left (next clockwise),
  // top (across), right (previous clockwise).
  const anchor = mySeat && CLOCKWISE.includes(mySeat) ? mySeat : 'S';
  const i = CLOCKWISE.indexOf(anchor);
  return {
    bottom: CLOCKWISE[i],
    left:   CLOCKWISE[(i + 1) % 4],
    top:    CLOCKWISE[(i + 2) % 4],
    right:  CLOCKWISE[(i + 3) % 4],
  };
}

const BID_VALUES = {
  '7S': 140,  '7C': 160,  '7D': 180,  '7H': 200,  '7NT': 220,
  '8S': 240,  '8C': 260,  '8D': 280,  '8H': 300,  '8NT': 320,
  '9S': 340,  '9C': 360,  '9D': 380,  '9H': 400,  '9NT': 420,
  '10S': 440, '10C': 460, '10D': 480, '10H': 500, '10NT': 520,
};

const SUIT_ORDER = { H: 0, C: 1, D: 2, S: 3 };
const RANK_ORDER = {
  J: 0, A: 1, K: 2, Q: 3,
  '10': 4, '9': 5, '8': 6, '7': 7, '6': 8, '5': 9, '4': 10,
};

function cardKey(card) {
  return `${card.rank}${card.suit}`;
}

// Sort by suit group first (trump > off-suits in SUIT_ORDER), then by rank within suit.
// Jokers have no suit entry so they default to 99, sorting them last.
function sortCards(cards) {
  const copy = cards.slice();
  copy.sort((a, b) => {
    const aJ = a.suit === 'JOKER';
    const bJ = b.suit === 'JOKER';
    if (aJ && bJ) return 0;
    if (aJ) return -1;
    if (bJ) return 1;
    const s = (SUIT_ORDER[a.suit] ?? 99) - (SUIT_ORDER[b.suit] ?? 99);
    if (s !== 0) return s;
    return (RANK_ORDER[a.rank] ?? 99) - (RANK_ORDER[b.rank] ?? 99);
  });
  return copy;
}

const body = document.body;
const code = body.dataset.code;
const name = body.dataset.name;

const socket = io({ transports: ['websocket', 'polling'] });

socket.on('connect', () => { socket.emit('hello', { code, name }); });

socket.on('error_msg', (data) => {
  console.warn('server:', data.msg);
  showToast(data.msg, { type: 'error' });
});
socket.on('info_msg', (data) => {
  showToast(data.msg, { type: 'info-strong', duration: 4000 });
});

function dismissToast(el) {
  if (!el || !el.parentNode) return;
  el.classList.remove('show');
  setTimeout(() => el.remove(), 200);
}

/**
 * @param {string} msg  — message text
 * @param {object} [opts]
 * @param {'info'|'info-strong'|'warn'|'error'} [opts.type]
 * @param {number} [opts.duration]  — ms before auto-dismiss (0 = permanent)
 * @param {boolean} [opts.dismissible]
 */
function showToast(msg, opts = {}) {
  const { type = 'info', duration = 3200, dismissable = false } = opts;
  const container = document.getElementById('toast-container');
  if (!container) return null;
  const el = document.createElement('div');
  el.className = 'toast' + (type ? ' ' + type : '');
  el.textContent = msg;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  if (dismissable) {
    el.style.cursor = 'pointer';
    el.title = 'Click to dismiss';
    el.addEventListener('click', () => dismissToast(el));
  } else {
    setTimeout(() => dismissToast(el), duration);
  }
  return el;
}

let isMuted = localStorage.getItem('muted500') === 'true';

const SOUNDS = {};
for (const name of ['shuffle', 'deal', 'playcard', 'taketrick']) {
  const a = new Audio(`/static/sounds/${name}.mp3`);
  a.preload = 'auto';
  SOUNDS[name] = a;
}

function playSound(name) {
  if (isMuted) return;
  const a = SOUNDS[name];
  if (!a) return;
  a.currentTime = 0;
  a.play().catch(() => {});
}

socket.on('sound', ({ name }) => { playSound(name); });

const FONT_SIZES = ['normal', 'large', 'xlarge'];
const FONT_LABELS = { normal: 'A', large: 'A+', xlarge: 'A++' };
let fontSizeIdx = Math.max(0, FONT_SIZES.indexOf(localStorage.getItem('fontsize500') || 'normal'));
function applyFontSize() {
  document.body.dataset.fontsize = FONT_SIZES[fontSizeIdx];
  document.getElementById('btn-font-size').textContent = 'Text size: ' + FONT_LABELS[FONT_SIZES[fontSizeIdx]];
}
applyFontSize();
document.getElementById('btn-font-size').addEventListener('click', () => {
  fontSizeIdx = (fontSizeIdx + 1) % FONT_SIZES.length;
  localStorage.setItem('fontsize500', FONT_SIZES[fontSizeIdx]);
  applyFontSize();
});

const muteBtn = document.getElementById('btn-mute');
function updateMuteBtn() {
  muteBtn.textContent = isMuted ? 'Unmute' : 'Mute';
  muteBtn.classList.toggle('muted', isMuted);
}
updateMuteBtn();
muteBtn.addEventListener('click', () => {
  isMuted = !isMuted;
  localStorage.setItem('muted500', String(isMuted));
  updateMuteBtn();
});

// Options dropdown toggle
const optionsBtn = document.getElementById('btn-options');
const optionsDropdown = document.getElementById('options-dropdown');
optionsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  optionsDropdown.classList.toggle('show');
});
document.addEventListener('click', () => optionsDropdown.classList.remove('show'));
optionsDropdown.addEventListener('click', () => optionsDropdown.classList.remove('show'));

document.getElementById('btn-toggle-target').addEventListener('click', () => {
  const newTarget = (state && state.target) === 500 ? 1000 : 500;
  socket.emit('set_target', { code, target: newTarget });
});

let state = null;

const ui = {
  selectedCardId: null,
  selectedDiscards: new Set(),   // card ids selected for discard (up to 5)
  firstBidHandShown: null,       // hand_id we've already shown "you bid first" for
  bidAutoOpenedHand: null,       // hand_id we've already auto-opened bid modal for
  handOrder: [],                 // card IDs in player's chosen display order (includes dead slots)
  handOrderHandId: null,         // hand_id handOrder was last built for
  isDragging: false,             // true while Sortable drag is in progress
  newKittyCardIds: new Set(),    // card IDs just added from kitty (for flash animation)
  firstBidToastEl: null,         // reference to the dismissable "you bid first" toast
  lastTrickPromptHandId: null,   // hand_id we've already shown the last-trick prompt for
  discardAutoExpandedHand: null, // hand_id for which we've already auto-expanded drawer
  prevTotalTricks: 0,            // for detecting newly taken tricks
  prevLastWinnerSeat: null,      // for detecting trick-taker toasts
  layDownModalShownHands: new Set(), // 'seat:hand_id' already shown lay-down popup
  layDownModalForSeat: null,     // which seat's lay-down is currently in the modal
};

socket.on('state', (s) => {
  state = s;
  render();
});

let spinnerShowing = false;

socket.on('first_dealer', ({ seat, seats }) => {
  document.getElementById('win-modal').classList.remove('show');
  runDealerSpinner(seat, seats || {});
});

function runDealerSpinner(finalSeat, seatNames) {
  const overlay = document.getElementById('dealer-spinner');
  const order = ['N', 'E', 'S', 'W'];
  for (const s of order) {
    const tile = document.querySelector(`.spin-tile[data-seat="${s}"]`);
    if (!tile) continue;
    tile.classList.remove('active');
    tile.querySelector('.spin-name').textContent = seatNames[s] || '';
  }
  const resultEl = document.getElementById('spinner-result');
  resultEl.textContent = '';
  overlay.classList.add('show');
  spinnerShowing = true;

  const finalIdx = order.indexOf(finalSeat);
  const baseSteps = 13;
  const totalSteps = baseSteps + ((finalIdx - ((baseSteps - 1) % 4) + 4) % 4);
  let step = 0;
  const highlight = (idx) => {
    order.forEach((s, k) => {
      const el = document.querySelector(`.spin-tile[data-seat="${s}"]`);
      if (el) el.classList.toggle('active', k === idx);
    });
  };
  const tick = () => {
    highlight(step % 4);
    step++;
    if (step < totalSteps) {
      const delay = 70 + step * 30;
      setTimeout(tick, delay);
    } else {
      const name = seatNames[finalSeat] || finalSeat;
      resultEl.textContent = `${name} (${finalSeat}) deals first`;
      setTimeout(() => {
        overlay.classList.remove('show');
        spinnerShowing = false;
        renderTakeButtons();
      }, 2200);
    }
  };
  tick();
}

socket.on('game_won', ({ winner, scores, seats }) => {
  document.getElementById('deal-modal').classList.remove('show');
  const myTeam = state && state.my_team;
  const won = myTeam === winner;
  const winnerSeats = winner === 'NS' ? ['N', 'S'] : ['E', 'W'];
  const winnerNames = winnerSeats.map(s => (seats && seats[s]) || s);
  const winnerStr = `${winnerNames[0]} and ${winnerNames[1]}`;
  const headline = document.getElementById('win-headline');
  const message = document.getElementById('win-message');
  if (won) {
    const partnerSeat = { N: 'S', S: 'N', E: 'W', W: 'E' }[state && state.my_seat];
    const partnerName = (seats && seats[partnerSeat]) || partnerSeat;
    headline.textContent = 'You win!';
    message.textContent = `You and ${partnerName} win! Congratulations!`;
  } else {
    headline.textContent = `${winnerStr} win!`;
    const snark = [
      'Here\'s your participation trophy 🏆',
      'You were technically present the whole time 👏',
      'At least you didn\'t forget how to hold cards 🃏',
      'A valiant effort from people who tried their best 😬',
      'You kept the winning team humble. Very selfless 🙏',
      'Not last place... oh wait, yes you are 😬',
      'You played with your whole heart. It just wasn\'t enough ❤️',
      'Some would call that a learning experience 📚',
      'The important thing is you had fun. Right? 😅',
      'Your ancestors are watching. They\'re concerned 👀',
      'The sick dog did not get better.',
      'If only you had a partner…',
    ];
    message.textContent = snark[Math.floor(Math.random() * snark.length)];
  }
  for (const team of ['NS', 'EW']) {
    document.getElementById(`win-pts-${team.toLowerCase()}`).textContent = scores[team] || 0;
    document.getElementById(`win-team-${team.toLowerCase()}`).textContent = displayTeam(team);
    document.getElementById(`win-score-${team.toLowerCase()}`)?.classList.toggle('winner', team === winner);
  }
  document.getElementById('win-modal').classList.add('show');
  if (won && typeof confetti !== 'undefined') {
    confetti({ particleCount: 150, spread: 80, origin: { y: 0.5 } });
    setTimeout(() => confetti({ particleCount: 80, spread: 60, origin: { x: 0.1, y: 0.6 } }), 400);
    setTimeout(() => confetti({ particleCount: 80, spread: 60, origin: { x: 0.9, y: 0.6 } }), 700);
  }
});

socket.on('discards_view', ({ cards }) => {
  const row = document.getElementById('discard-review-row');
  row.innerHTML = '';
  for (const c of cards || []) {
    const el = cardEl(c, { playable: false });
    row.appendChild(el);
  }
  document.getElementById('discard-review-modal').classList.add('show');
});

socket.on('discards_recalled', ({ card_ids }) => {
  document.getElementById('discard-review-modal').classList.remove('show');
  ui.selectedDiscards = new Set(card_ids);
});

socket.on('hand_recalled', ({ seat }) => {
  // Allow the same seat to lay down again this hand
  if (state) ui.layDownModalShownHands.delete(`${seat}:${state.hand_id}`);
  if (ui.layDownModalForSeat === seat) {
    document.getElementById('lay-down-modal').classList.remove('show');
    ui.layDownModalForSeat = null;
  }
  if (state && seat === state.my_seat) {
    document.getElementById('laid-down-mine-modal').classList.remove('show');
  }
});

socket.on('last_trick', ({ last_trick, taker, can_undo }) => {
  if (!last_trick || Object.keys(last_trick).length === 0) {
    showToast('No previous trick to review yet.');
    return;
  }
  const pos = positions(state && state.my_seat);
  for (const p of ['top', 'left', 'right', 'bottom']) {
    const slot = document.querySelector(`#review-modal .review-slot[data-pos="${p}"]`);
    if (!slot) continue;
    slot.innerHTML = '';
    slot.classList.remove('empty');
    const seat = pos[p];
    const tag = document.createElement('div');
    tag.className = 'seat-tag';
    tag.textContent = seat;
    slot.appendChild(tag);
    const c = last_trick[seat];
    if (c) {
      slot.appendChild(cardEl(c, { playable: false }));
    } else {
      slot.classList.add('empty');
      const dash = document.createElement('div');
      dash.textContent = '—';
      slot.appendChild(dash);
    }
  }
  const takerEl = document.getElementById('review-taker');
  takerEl.textContent = taker ? `Taken by ${displayTeam(taker)}` : '';
  const undoBtn = document.getElementById('btn-review-undo');
  undoBtn.style.display = can_undo ? '' : 'none';
  document.getElementById('review-modal').classList.add('show');
});

// Master render: called on every state update. Runs all sub-renders unconditionally.
// Sub-renders are cheap enough for this game's scale; no diffing needed.
function render() {
  if (!state) return;

  document.getElementById('room-code').textContent = `Room: ${state.code}`;
  document.getElementById('tc-ns').textContent = state.tricks_taken.NS || 0;
  document.getElementById('tc-ew').textContent = state.tricks_taken.EW || 0;

  if (state.bid && ui.firstBidToastEl) {
    dismissToast(ui.firstBidToastEl);
    ui.firstBidToastEl = null;
  }
  renderBid();
  renderBadges();
  renderHand();
  renderOpponents();
  renderTrick();
  renderStatus();
  renderTakeButtons();
  renderScorecard();
  maybeShowFirstBidder();
  maybeAutoOpenBid();
  maybeShowLastTrickPrompt();
  maybeShowTrickTakenToast();
  maybeShowLayDownModal();

  document.getElementById('seat-picker').classList.toggle('show', !state.my_seat);
  updateSeatButtons();
}

function nameOf(seat) {
  return (state.seats && state.seats[seat]) || seat;
}

function leftOfDealer() {
  if (!state.dealer) return null;
  const i = CLOCKWISE.indexOf(state.dealer);
  return i < 0 ? null : CLOCKWISE[(i + 1) % 4];
}

function handIsDealt() {
  const counts = state.hand_counts || {};
  const t = state.tricks_taken || {};
  // Also true if tricks have been taken (all cards played but hand not yet officially ended)
  return SEATS.some(s => (counts[s] || 0) > 0) || (t.NS || 0) + (t.EW || 0) > 0;
}

function canCollectKitty() {
  return !!(state.bid && state.my_seat === state.bid.seat && (state.kitty_size || 0) > 0);
}

function inDiscardPhase() {
  if (!state.bid) return false;
  const counts = state.hand_counts || {};
  return (counts[state.bid.seat] || 0) > 10;
}

function isMyDiscardTurn() {
  return inDiscardPhase() && state.my_seat === state.bid.seat;
}

function anyCardPlayedThisHand() {
  if (state.trick && Object.keys(state.trick).length > 0) return true;
  const t = state.tricks_taken || {};
  return (t.NS || 0) > 0 || (t.EW || 0) > 0;
}

function canPlayCards() {
  if (!state || !state.bid) return false;
  if ((state.kitty_size || 0) > 0) return false;
  const counts = state.hand_counts || {};
  if ((counts[state.bid.seat] || 0) > 10) return false;
  return true;
}

function renderStatus() {
  const el = document.getElementById('turn-status');
  if (!el) return;
  el.className = 'turn-status';
  let text = '';
  let mine = false;
  if (!handIsDealt()) {
    // dealer's "click deal" message is now the centered Deal button, not turn-status.
    if (state.my_seat && state.my_seat !== state.dealer && state.dealer) {
      text = `Waiting on ${nameOf(state.dealer)} to deal`;
    }
  } else if (state.bid && (state.kitty_size || 0) > 0 && !canCollectKitty()) {
    text = `Waiting on ${nameOf(state.bid.seat)} to collect the kitty`;
  } else if (inDiscardPhase()) {
    // bidder sees the center-discard button; others see waiting text.
    if (!isMyDiscardTurn()) {
      text = `Waiting on ${nameOf(state.bid.seat)} to discard`;
    }
  } else if (state.to_play) {
    if (state.to_play === state.my_seat) {
      text = 'Your turn';
      mine = true;
    } else {
      text = `Waiting on ${nameOf(state.to_play)}`;
    }
    // No text when trick is full — the center take-trick button handles that
  }
  el.textContent = text;
  if (mine) el.classList.add('mine');
  el.classList.toggle('empty', !text);
}

function renderTakeButtons() {
  const full = state.trick && Object.keys(state.trick).length === 4;
  // Bottom-bar take trick: hidden (we use the center button now)
  const takeTrick = document.getElementById('btn-take-trick');
  if (takeTrick) takeTrick.classList.add('js-hidden');
  // Center take-trick button
  const centerTake = document.getElementById('center-take-trick');
  if (centerTake) centerTake.classList.toggle('show', !!full);
  const dealModal = document.getElementById('deal-modal');
  if (dealModal) {
    const isDealer = state.my_seat && state.my_seat === state.dealer;
    const winModalOpen = document.getElementById('win-modal').classList.contains('show');
    dealModal.classList.toggle('show', !!(isDealer && !handIsDealt() && !spinnerShowing && !winModalOpen));
  }
  const collectModal = document.getElementById('collect-kitty-modal');
  if (collectModal) collectModal.classList.toggle('show', canCollectKitty());

  const discardModal = document.getElementById('discard-modal');
  if (discardModal) {
    discardModal.classList.toggle('show', isMyDiscardTurn());
    const count = ui.selectedDiscards.size;
    const countEl = document.getElementById('discard-modal-count');
    if (countEl) countEl.textContent = `${count} / 5 selected`;
    const confirmBtn = document.getElementById('btn-discard-confirm');
    if (confirmBtn) confirmBtn.disabled = count !== 5;
  }
  const redeal = document.getElementById('btn-redeal');
  if (redeal) {
    const canRedeal = handIsDealt() && !state.bid && !anyCardPlayedThisHand()
                      && !inDiscardPhase() && state.my_seat === state.dealer;
    redeal.classList.toggle('js-hidden', !canRedeal);
  }
  const rd = document.getElementById('btn-review-discards');
  if (rd) {
    const canReview = !!(state.bid && state.my_seat === state.bid.seat
                         && (state.discards_count || 0) > 0
                         && !anyCardPlayedThisHand());
    rd.classList.toggle('js-hidden', !canReview);
  }
  const endHand = document.getElementById('btn-end-hand');
  if (endHand) endHand.classList.toggle('js-hidden', state.my_seat !== state.scorekeeper);

  const toggleTarget = document.getElementById('btn-toggle-target');
  if (toggleTarget) {
    const isScorekeeper = state.my_seat === state.scorekeeper;
    toggleTarget.classList.toggle('js-hidden', !isScorekeeper);
    const target = state.target || 1000;
    toggleTarget.textContent = target === 1000 ? 'Game to 500' : 'Game to 1000';
  }

  // Lay down / recall buttons
  const layDownBtn = document.getElementById('btn-lay-down');
  const recallLayDownBtn = document.getElementById('btn-recall-lay-down');
  if (layDownBtn && recallLayDownBtn) {
    const myLaidDown = !!(state.laid_down && state.my_seat && state.laid_down[state.my_seat]);
    layDownBtn.classList.toggle('js-hidden', !(canPlayCards() && !myLaidDown));
    recallLayDownBtn.classList.toggle('js-hidden', !myLaidDown);
  }
}

function maybeShowFirstBidder() {
  if (!state.my_seat) return;
  if (!state.dealer || !state.hand_id) return;
  if (!handIsDealt() || state.bid) return;
  if (leftOfDealer() !== state.my_seat) return;
  if (ui.firstBidHandShown === state.hand_id) return;
  if (ui.firstBidToastEl) { dismissToast(ui.firstBidToastEl); ui.firstBidToastEl = null; }
  ui.firstBidHandShown = state.hand_id;
  ui.firstBidToastEl = showToast("You bid first — bidding opens with you.", { type: 'info-strong', dismissable: true });
}

function maybeAutoOpenBid() {
  if (!state.my_seat) return;
  if (!state.scorekeeper || !state.hand_id) return;
  if (!handIsDealt() || state.bid) return;
  if (state.my_seat !== state.scorekeeper) return;
  if (ui.bidAutoOpenedHand === state.hand_id) return;
  ui.bidAutoOpenedHand = state.hand_id;
  if (isMobileLayout()) {
    showToast('Tap "Bid" to set the winning bid.', { type: 'info-strong', duration: 5000 });
    return;
  }
  openBidModal();
}

function openBidModal() {
  document.getElementById('btn-bid-reset').style.display = state?.bid ? '' : 'none';
  bidSeat.innerHTML = '';
  for (const s of SEATS) {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = (state.seats && state.seats[s]) ? `${state.seats[s]} (${s})` : s;
    bidSeat.appendChild(opt);
  }
  if (state?.bid) {
    bidSeat.value = state.bid.seat;
    bidTricks.value = String(state.bid.tricks);
    bidSuit.value = state.bid.suit;
  } else if (state?.my_seat) {
    bidSeat.value = state.my_seat;
  }
  updateBidValue();
  bidModal.classList.add('show');
}

function renderBid() {
  const disp = document.getElementById('bid-display');
  if (state.bid) {
    const { seat, tricks, suit, value } = state.bid;
    disp.textContent = `${nameOf(seat)} · ${tricks} ${SUIT_GLYPH[suit] || suit} · ${value}`;
  } else {
    disp.textContent = state.my_seat === state.scorekeeper ? '— set bid —' : '— waiting for bid —';
  }
  const btnBid = document.getElementById('btn-bid');
  if (btnBid) btnBid.classList.toggle('static', state.my_seat !== state.scorekeeper);
}

function renderBadges() {
  const seats = state.seats || {};
  const pos = positions(state.my_seat);
  for (const p of ['top', 'left', 'right', 'bottom']) {
    const el = document.getElementById(`slot-${p}-badge`);
    if (!el) continue;
    const seat = pos[p];
    const label = seats[seat] || 'empty';
    const dealerMark = state.dealer === seat ? ' · D' : '';
    const skMark = seat === state.scorekeeper ? ' · SK' : '';
    if (state.my_seat && p === 'bottom') {
      el.textContent = `YOU · ${label} · ${seat} · TEAM ${displayTeam(state.my_team)}${dealerMark}${skMark}`;
    } else {
      const teamTag = seats[seat] ? ` (${displayTeam(teamOf(seat))})` : '';
      el.textContent = `${seat} · ${label}${teamTag}${dealerMark}${skMark}`;
    }
  }
}

function teamOf(seat) { return (seat === 'N' || seat === 'S') ? 'NS' : 'EW'; }
function displayTeam(t) { return t === 'EW' ? 'WE' : t; }

function updateHandOrder(cards) {
  const currentSet = new Set(cards.map(cardKey));
  if (state.hand_id !== ui.handOrderHandId) {
    // handOrder persists the user's drag-reordered card sequence across state updates.
    // handOrderHandId tracks which deal the order belongs to; resets on new deal.
    // New deal — fresh sort, clear any leftover kitty highlights.
    ui.newKittyCardIds.clear();
    ui.handOrder = sortCards(cards).map(cardKey);
  } else {
    // Same hand: dead IDs (played/discarded) stay in handOrder as sticky slots so
    // recalled cards return to the same position. Only insert genuinely new cards
    // (kitty collect) at their sorted position among currently visible cards.
    const existingSet = new Set(ui.handOrder);
    const newCards = cards.filter(c => !existingSet.has(cardKey(c)));
    if (newCards.length > 0) {
      // Insert kitty cards at their suit-sorted position and mark them for flash
      const sorted = sortCards(cards).map(cardKey);
      for (const c of newCards) {
        const id = cardKey(c);
        const sortedIdx = sorted.indexOf(id);
        const insertBefore = sorted.slice(sortedIdx + 1).find(k => ui.handOrder.includes(k));
        const pos = insertBefore ? ui.handOrder.indexOf(insertBefore) : ui.handOrder.length;
        ui.handOrder.splice(pos, 0, id);
        ui.newKittyCardIds.add(id);
      }
      setTimeout(() => { for (const c of newCards) ui.newKittyCardIds.delete(cardKey(c)); }, 1600);
    }
    // (no else — dead IDs already in handOrder, renderHand skips them automatically)
  }
  ui.handOrderHandId = state.hand_id;
}

function renderHand() {
  // Skip re-rendering during drag — Sortable.js manages DOM during drag; rebuilding would break it.
  if (ui.isDragging) return;
  const container = document.getElementById('hand-bottom');
  container.innerHTML = '';
  if (!state.my_seat) return;
  // Keep drawer pinned to viewport bottom; adjust table-area padding to match drawer height
  if (handDrawer) {
    const isKitty = (state.my_hand || []).length > 10;
    handDrawer.classList.toggle('has-kitty', isKitty);
    document.documentElement.style.setProperty('--drawer-height', isKitty ? '175px' : '130px');
    // Auto-expand drawer once when entering discard phase so all 15 cards are accessible
    if (hasDrawer() && isMyDiscardTurn() && ui.discardAutoExpandedHand !== state.hand_id) {
      ui.discardAutoExpandedHand = state.hand_id;
      expandDrawer();
    }
  }
  updateHandOrder(state.my_hand);
  const cardById = new Map(state.my_hand.map(c => [cardKey(c), c]));
  const handIds = new Set(cardById.keys());
  const discardMode = isMyDiscardTurn();
  if (discardMode) {
    ui.selectedCardId = null;
    for (const id of Array.from(ui.selectedDiscards)) {
      if (!handIds.has(id)) ui.selectedDiscards.delete(id);
    }
  } else {
    ui.selectedDiscards.clear();
    if (ui.selectedCardId && !handIds.has(ui.selectedCardId)) ui.selectedCardId = null;
    if (state.to_play && state.to_play !== state.my_seat) ui.selectedCardId = null;
  }
  for (const id of ui.handOrder) {
    const card = cardById.get(id);
    if (!card) continue;
    const el = cardEl(card, { playable: true, discardMode });
    if (ui.newKittyCardIds.has(id)) el.classList.add('card-new');
    if (discardMode) {
      if (ui.selectedDiscards.has(id)) el.classList.add('selected');
    } else if (id === ui.selectedCardId) {
      el.classList.add('selected');
    }
    container.appendChild(el);
  }
}

function renderOpponents() {
  const pos = positions(state.my_seat);
  for (const p of ['top', 'left', 'right']) {
    const el = document.getElementById(`hand-${p}`);
    if (!el) continue;
    el.innerHTML = '';
    if (!state.my_seat) continue;
    const seat = pos[p];
    el.className = p === 'left' || p === 'right' ? 'hand-back vertical' : 'hand-back';
    const count = (state.hand_counts && state.hand_counts[seat]) || 0;
    for (let i = 0; i < count; i++) {
      const back = document.createElement('div');
      back.className = 'card-back';
      el.appendChild(back);
    }
  }
}

function renderTrick() {
  const pos = positions(state.my_seat);
  for (const p of ['top', 'left', 'right', 'bottom']) {
    const slot = document.querySelector(`.trick-slot[data-pos="${p}"]`);
    if (!slot) continue;
    slot.innerHTML = '';
    const seat = pos[p];

    // Opponent name label (shown on mobile via CSS)
    if (p !== 'bottom' && state.my_seat) {
      const nameEl = document.createElement('div');
      nameEl.className = 'trick-player-name';
      const dealerMark = seat === state.dealer ? ' · D' : '';
      nameEl.textContent = nameOf(seat) + dealerMark;
      slot.appendChild(nameEl);
    }

    const c = state.trick && state.trick[seat];
    if (c) {
      const el = cardEl(c, { playable: false });
      if (p === 'bottom' && state.my_seat) {
        el.classList.add('recallable');
        el.title = 'Click to take back';
        el.addEventListener('click', () => {
          socket.emit('recall_card', { code });
        });
      }
      slot.appendChild(el);
    } else {
      const label = document.createElement('span');
      label.className = 'seat-label';
      label.textContent = seat === state.dealer ? seat + ' · D' : seat;
      slot.appendChild(label);
    }
  }
}

function renderScorecard() {
  const ns = state.score.NS || 0;
  const ew = state.score.EW || 0;
  document.getElementById('total-ns').textContent = ns;
  document.getElementById('total-ew').textContent = ew;
  const target = state.target || 1000;
  const targetEl = document.getElementById('score-target');
  if (targetEl) targetEl.textContent = `first to ${target}`;
  const nsWon = ns >= target, ewWon = ew >= target;
  document.querySelector('.team-total.ns').classList.toggle('winner', nsWon);
  document.querySelector('.team-total.ew').classList.toggle('winner', ewWon);
  const body = document.getElementById('score-body');
  body.innerHTML = '';
  for (const h of state.history || []) {
    const tr = document.createElement('tr');
    const dealerFirst = ((state.seats && state.seats[h.dealer]) || '').charAt(0);
    const dealerInitial = dealerFirst ? `${dealerFirst} (${h.dealer})` : (h.dealer || '');
    const bidderFirst = ((state.seats && state.seats[h.bid.seat]) || '').charAt(0);
    const bidderInitial = bidderFirst ? `${bidderFirst} (${h.bid.seat})` : h.bid.seat;
    const bidTxt = `${bidderInitial} ${h.bid.tricks}${SUIT_GLYPH[h.bid.suit] || h.bid.suit}`;
    const ns = h.delta.NS >= 0 ? `+${h.delta.NS}` : String(h.delta.NS).replace('-', '−');
    const ew = h.delta.EW >= 0 ? `+${h.delta.EW}` : String(h.delta.EW).replace('-', '−');
    tr.innerHTML = `<td>${dealerInitial}</td><td>${bidTxt}</td>` +
                   `<td class="v ns ${h.delta.NS < 0 ? 'neg' : ''}">${ns}</td>` +
                   `<td class="v ew ${h.delta.EW < 0 ? 'neg' : ''}">${ew}</td>`;
    body.appendChild(tr);
  }
  const wrap = document.querySelector('.score-rows-wrap');
  if (wrap) requestAnimationFrame(() => { wrap.scrollTop = wrap.scrollHeight; });
}

// Build a card DOM element from a card object.
// Callers may add extra classes or event listeners after creation.
function makeCardEl(card) {
  const el = document.createElement('div');
  const suitClass = `suit-${card.suit}`;
  el.className = `card ${suitClass}`;
  el.dataset.id = cardKey(card);
  el.innerHTML = `<div class="rank">${card.rank}</div><div class="suit">${SUIT_GLYPH[card.suit]}</div>`;
  return el;
}

function cardEl(card, { playable, discardMode = false }) {
  let el;
  if (card.suit === 'JOKER') {
    el = document.createElement('div');
    el.className = 'card joker';
    el.innerHTML = `<div class="rank">JKR</div><div class="suit">★</div>`;
  } else {
    el = makeCardEl(card);
  }
  el.dataset.cardId = cardKey(card);
  if (playable) {
    const id = `${card.rank}${card.suit}`;
    el.addEventListener('click', () => {
      if (discardMode) {
        if (ui.selectedDiscards.has(id)) {
          ui.selectedDiscards.delete(id);
        } else if (ui.selectedDiscards.size >= 5) {
          showToast('5 already selected — deselect one first.', { type: 'error' });
          return;
        } else {
          ui.selectedDiscards.add(id);
        }
        renderHand();
        renderTakeButtons();
        return;
      }
      if (!canPlayCards()) {
        showToast('Waiting on the kitty to be discarded.', { type: 'error' });
        return;
      }
      if (ui.selectedCardId === id) {
        ui.selectedCardId = null;
        socket.emit('play_card', { code, card_id: id });
        collapseDrawer();
      } else {
        const prev = document.querySelector('#hand-bottom .card.selected');
        if (prev) prev.classList.remove('selected');
        ui.selectedCardId = id;
        el.classList.add('selected');
      }
    });
  }
  return el;
}

function updateSeatButtons() {
  const open = new Set(state.open_seats || []);
  document.querySelectorAll('.seat-btns button').forEach(btn => {
    const seat = btn.dataset.seat;
    btn.disabled = !open.has(seat);
  });
}

// ------- seat click handlers -------
// Listeners are attached once at startup; updateSeatButtons() manages disabled state each render.
document.querySelectorAll('.seat-btns button').forEach(btn => {
  btn.addEventListener('click', () => {
    socket.emit('take_seat', { code, seat: btn.dataset.seat });
  });
});

// ------- top-level buttons -------
document.getElementById('btn-deal-confirm').addEventListener('click', () => {
  socket.emit('deal', { code });
});
document.getElementById('btn-collect-kitty-confirm').addEventListener('click', () => {
  socket.emit('collect_kitty', { code });
});
document.getElementById('btn-discard-confirm').addEventListener('click', () => {
  if (ui.selectedDiscards.size !== 5) return;
  socket.emit('discard', { code, card_ids: Array.from(ui.selectedDiscards) });
  ui.selectedDiscards.clear();
});
const appEl = document.getElementById('app');
const scoreTabBtn = document.getElementById('btn-score-tab');

// ≤600px: portrait phones; landscape condition catches short-viewport landscape phones
const isMobileLayout = () => window.innerWidth <= 600 || (window.innerHeight <= 500 && window.innerWidth > window.innerHeight);

// ≤1024px: covers all tablets (iPad Pro 11" = 834px, iPad Pro 12.9" = 1024px) in portrait
const hasDrawer = () => window.innerWidth <= 1024 || (window.innerHeight <= 500 && window.innerWidth > window.innerHeight);

// Set room code in options dropdown (mobile only, hidden on desktop via CSS)
const optionsRoomCode = document.getElementById('options-room-code');
if (optionsRoomCode) optionsRoomCode.textContent = `Room: ${code}`;

// Hand drawer expand/collapse
const handDrawer = document.getElementById('hand-drawer');
const handDrawerToggle = document.getElementById('btn-hand-drawer-toggle');
function collapseDrawer() {
  if (!handDrawer) return;
  handDrawer.classList.remove('expanded');
  if (handDrawerToggle) handDrawerToggle.textContent = '⌃';
}
function expandDrawer() {
  if (!handDrawer) return;
  handDrawer.classList.add('expanded');
  if (handDrawerToggle) handDrawerToggle.textContent = '⌄';
}
if (handDrawerToggle) {
  handDrawerToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    handDrawer.classList.contains('expanded') ? collapseDrawer() : expandDrawer();
  });
}
// Click outside expanded drawer to close it.
// Use composedPath() so the check still works if the click handler rebuilt the DOM
// (e.g. selecting a discard card re-renders the hand, detaching e.target before we check).
document.addEventListener('click', (e) => {
  if (handDrawer && handDrawer.classList.contains('expanded')) {
    const path = e.composedPath ? e.composedPath() : [e.target];
    if (!path.includes(handDrawer)) collapseDrawer();
  }
});

function collapseScorecard() {
  if (isMobileLayout()) {
    appEl.classList.remove('scorecard-open');
  } else {
    appEl.classList.add('scorecard-collapsed');
    scoreTabBtn.style.display = '';
  }
}
function expandScorecard() {
  if (isMobileLayout()) {
    appEl.classList.add('scorecard-open');
  } else {
    appEl.classList.remove('scorecard-collapsed');
    scoreTabBtn.style.display = 'none';
  }
}
// Auto-collapse on mobile and tablet (≤1024px)
if (isMobileLayout() || (window.innerWidth <= 1024 && window.innerWidth > 600)) {
  appEl.classList.remove('scorecard-open');
  appEl.classList.add('scorecard-collapsed');
  if (!isMobileLayout()) scoreTabBtn.style.display = '';  // show score tab on tablet
}

document.getElementById('btn-collapse-score').addEventListener('click', collapseScorecard);
scoreTabBtn.addEventListener('click', expandScorecard);
// Close scorecard overlay on mobile when clicking outside it
appEl.addEventListener('click', (e) => {
  if (isMobileLayout() && appEl.classList.contains('scorecard-open')) {
    if (!e.target.closest('.scorecard')) collapseScorecard();
  }
});
document.getElementById('btn-redeal').addEventListener('click', () => {
  socket.emit('redeal', { code });
});
document.getElementById('btn-review-discards').addEventListener('click', () => {
  socket.emit('review_discards', { code });
});
document.getElementById('btn-discard-review-recall').addEventListener('click', () => {
  socket.emit('recall_discards', { code });
});
document.getElementById('btn-discard-review-close').addEventListener('click', () => {
  document.getElementById('discard-review-modal').classList.remove('show');
});
document.getElementById('btn-take-trick').addEventListener('click', () => {
  socket.emit('take_trick', { code });
});
document.getElementById('btn-review').addEventListener('click', () => {
  socket.emit('review_last_trick', { code });
});
document.getElementById('btn-exit-lobby').addEventListener('click', () => {
  window.location.href = '/';
});
document.getElementById('btn-review-close').addEventListener('click', () => {
  document.getElementById('review-modal').classList.remove('show');
});
document.getElementById('btn-review-undo').addEventListener('click', () => {
  socket.emit('undo_take_trick', { code });
  document.getElementById('review-modal').classList.remove('show');
});

// ------- bid modal -------
const bidModal = document.getElementById('bid-modal');
const bidSeat = document.getElementById('bid-seat');
const bidTricks = document.getElementById('bid-tricks');
const bidSuit = document.getElementById('bid-suit');
const bidValueEl = document.getElementById('bid-value');

function updateBidValue() {
  const key = `${bidTricks.value}${bidSuit.value}`;
  bidValueEl.textContent = BID_VALUES[key] || '—';
}
bidTricks.addEventListener('change', updateBidValue);
bidSuit.addEventListener('change', updateBidValue);

document.getElementById('btn-bid').addEventListener('click', () => {
  if (state?.bid && (state.kitty_size || 0) === 0 && handIsDealt()) {
    showToast('Bidding is locked — the kitty has been collected.', { type: 'error' });
    return;
  }
  openBidModal();
});
document.getElementById('btn-bid-reset').addEventListener('click', () => {
  socket.emit('clear_bid', { code });
  bidModal.classList.remove('show');
});
document.getElementById('btn-bid-cancel').addEventListener('click', () => {
  bidModal.classList.remove('show');
});
document.getElementById('btn-bid-confirm').addEventListener('click', () => {
  socket.emit('set_bid', {
    code,
    seat: bidSeat.value,
    tricks: parseInt(bidTricks.value, 10),
    suit: bidSuit.value,
  });
  bidModal.classList.remove('show');
});

// ------- end-hand modal -------
const endModal = document.getElementById('end-modal');
const endTricks = document.getElementById('end-tricks');
const endBidSummary = document.getElementById('end-bid-summary');

document.getElementById('btn-end-hand').addEventListener('click', () => {
  if (state?.my_seat !== state?.scorekeeper) {
    showToast('Only the scorekeeper (North) can end the hand.', { type: 'error' });
    return;
  }
  if (!state?.bid) {
    showToast('Set the winning bid first (click the bid panel at the top).', { type: 'error' });
    return;
  }
  const { seat, tricks, suit, value } = state.bid;
  const biddingTeam = teamOf(seat);
  const nonBiddingTeam = biddingTeam === 'NS' ? 'EW' : 'NS';
  endBidSummary.textContent = `${displayTeam(biddingTeam)} bid ${tricks} ${SUIT_GLYPH[suit] || suit} (${value})`;
  endTricks.value = String(state.tricks_taken[nonBiddingTeam] || 0);
  endModal.classList.add('show');
});
document.getElementById('btn-end-cancel').addEventListener('click', () => {
  endModal.classList.remove('show');
});
document.getElementById('btn-new-game').addEventListener('click', () => {
  socket.emit('new_game', { code });
  document.getElementById('win-modal').classList.remove('show');
});
document.getElementById('btn-end-confirm').addEventListener('click', () => {
  const nonBidderTricks = parseInt(endTricks.value, 10);
  socket.emit('end_hand', {
    code,
    bidder_tricks_taken: 10 - nonBidderTricks,
  });
  endModal.classList.remove('show');
});

// ------- center take-trick -------
document.getElementById('center-take-trick').addEventListener('click', () => {
  socket.emit('take_trick', { code });
});

// ------- last-trick prompt (scorekeeper only) -------
document.getElementById('btn-last-trick-end').addEventListener('click', () => {
  document.getElementById('last-trick-modal').classList.remove('show');
  document.getElementById('btn-end-hand').click();
});
document.getElementById('btn-last-trick-later').addEventListener('click', () => {
  document.getElementById('last-trick-modal').classList.remove('show');
});

function maybeShowLastTrickPrompt() {
  if (!state) return;
  if (state.my_seat !== state.scorekeeper) return;
  if (!state.bid) return;
  const t = state.tricks_taken || {};
  if ((t.NS || 0) + (t.EW || 0) !== 10) return;
  if (ui.lastTrickPromptHandId === state.hand_id) return;
  ui.lastTrickPromptHandId = state.hand_id;
  document.getElementById('last-trick-modal').classList.add('show');
}

// ------- trick-taken toast -------
function maybeShowTrickTakenToast() {
  if (!state) return;
  const t = state.tricks_taken || {};
  const total = (t.NS || 0) + (t.EW || 0);
  if (total > ui.prevTotalTricks && state.last_trick_winner_seat &&
      state.last_trick_winner_seat !== ui.prevLastWinnerSeat) {
    const name = nameOf(state.last_trick_winner_seat);
    showToast(`${name} took the trick`, { type: 'info', duration: 2200 });
  }
  ui.prevTotalTricks = total;
  ui.prevLastWinnerSeat = state.last_trick_winner_seat || null;
}

// ------- lay down -------
document.getElementById('btn-lay-down').addEventListener('click', () => {
  document.getElementById('lay-down-confirm-modal').classList.add('show');
});
document.getElementById('btn-lay-down-confirm-cancel').addEventListener('click', () => {
  document.getElementById('lay-down-confirm-modal').classList.remove('show');
});
document.getElementById('btn-lay-down-confirm-ok').addEventListener('click', () => {
  document.getElementById('lay-down-confirm-modal').classList.remove('show');
  socket.emit('lay_down', { code });
});
document.getElementById('btn-laid-down-mine-recall').addEventListener('click', () => {
  document.getElementById('laid-down-mine-modal').classList.remove('show');
  socket.emit('recall_lay_down', { code, seat: state && state.my_seat });
});
document.getElementById('btn-recall-lay-down').addEventListener('click', () => {
  socket.emit('recall_lay_down', { code, seat: state && state.my_seat });
});
document.getElementById('btn-lay-down-got-it').addEventListener('click', () => {
  document.getElementById('lay-down-modal').classList.remove('show');
  ui.layDownModalForSeat = null;
});
document.getElementById('btn-lay-down-dismiss').addEventListener('click', () => {
  if (ui.layDownModalForSeat) {
    ui.layDownModalShownHands.delete(`${ui.layDownModalForSeat}:${state && state.hand_id}`);
    socket.emit('recall_lay_down', { code, seat: ui.layDownModalForSeat });
    ui.layDownModalForSeat = null;
  }
  document.getElementById('lay-down-modal').classList.remove('show');
});
document.getElementById('btn-lay-down-end-hand').addEventListener('click', () => {
  if (!ui.layDownModalForSeat || !state || !state.bid) return;
  document.getElementById('lay-down-modal').classList.remove('show');
  const layDownSeat = ui.layDownModalForSeat;
  ui.layDownModalForSeat = null;

  // Award all remaining tricks to the laying-down player's team
  const t = state.tricks_taken || {};
  const remaining = 10 - (t.NS || 0) - (t.EW || 0);
  const layDownTeam = teamOf(layDownSeat);
  const biddingTeam = teamOf(state.bid.seat);
  const nonBiddingTeam = biddingTeam === 'NS' ? 'EW' : 'NS';
  const nonBidderTricks = layDownTeam === nonBiddingTeam
    ? (t[nonBiddingTeam] || 0) + remaining
    : (t[nonBiddingTeam] || 0);

  const { seat, tricks, suit, value } = state.bid;
  endBidSummary.textContent = `${displayTeam(biddingTeam)} bid ${tricks} ${SUIT_GLYPH[suit] || suit} (${value})`;
  endTricks.value = String(nonBidderTricks);
  endModal.classList.add('show');
});

function maybeShowLayDownModal() {
  if (!state || !state.my_seat) return;
  const laid = state.laid_down || {};

  // "You've laid down" modal for the laying-down player themselves
  const myLaidDown = !!(laid[state.my_seat]);
  const mineDlg = document.getElementById('laid-down-mine-modal');
  if (myLaidDown && !mineDlg.classList.contains('show')) {
    const skName = nameOf(state.scorekeeper);
    document.getElementById('laid-down-mine-msg').textContent =
      `If everyone agrees, ${skName} will tally the score.`;
    mineDlg.classList.add('show');
  } else if (!myLaidDown) {
    mineDlg.classList.remove('show');
  }

  // Close modal if the player recalled their hand
  if (ui.layDownModalForSeat && !laid[ui.layDownModalForSeat]) {
    document.getElementById('lay-down-modal').classList.remove('show');
    ui.layDownModalForSeat = null;
  }
  // Show popup to everyone except the laying-down player (unless they're the scorekeeper,
  // who needs the End Hand button even when it's their own hand)
  for (const [seat, cards] of Object.entries(laid)) {
    if (seat === state.my_seat && state.my_seat !== state.scorekeeper) continue;
    const key = `${seat}:${state.hand_id}`;
    if (ui.layDownModalShownHands.has(key)) continue;
    ui.layDownModalShownHands.add(key);
    ui.layDownModalForSeat = seat;
    const row = document.getElementById('lay-down-cards-row');
    row.innerHTML = '';
    for (const c of cards) row.appendChild(cardEl(c, { playable: false }));
    document.getElementById('lay-down-player-name').textContent = nameOf(seat);
    const isSK = state.my_seat === state.scorekeeper;
    document.getElementById('lay-down-btns-sk').style.display = isSK ? '' : 'none';
    document.getElementById('lay-down-btns-other').style.display = isSK ? 'none' : '';
    document.getElementById('lay-down-modal').classList.add('show');
    break;
  }
}

// ------- drag-to-reorder hand -------
if (typeof Sortable !== 'undefined') {
  const handEl = document.getElementById('hand-bottom');
  if (handEl) {
    Sortable.create(handEl, {
      animation: 150,
      draggable: '.card',
      ghostClass: 'sortable-ghost',
      chosenClass: 'sortable-chosen',
      dragClass: 'sortable-drag',
      forceFallback: false,       // use native DnD on desktop (no lag); iOS auto-falls back to touch
      fallbackOnBody: false,      // keep ghost in container so coordinates stay viewport-relative
      fallbackTolerance: 8,       // px of movement before drag starts (taps stay as clicks)
      scroll: false,              // prevent any scroll offset from shifting ghost position
      onStart: () => { ui.isDragging = true; },
      onEnd: () => {
        ui.isDragging = false;
        const handIds = new Set(state && state.my_hand ? state.my_hand.map(cardKey) : []);
        const newVisible = Array.from(handEl.querySelectorAll('.card'))
          .map(el => el.dataset.cardId)
          .filter(id => id && handIds.has(id));
        // Replace visible slots in handOrder with the new drag order,
        // leaving dead (played/discarded) slot IDs at their positions.
        let vIdx = 0;
        ui.handOrder = ui.handOrder.map(id => handIds.has(id) ? (newVisible[vIdx++] ?? id) : id);
      },
    });
  }
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js');
}
