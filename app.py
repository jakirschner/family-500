import logging
import os
import random
from flask import Flask, render_template, request, redirect, url_for, session, send_from_directory
from flask_socketio import SocketIO, emit, join_room, leave_room

from deck import card_id
from rooms import store, deal_new_hand, Player, TEAM_OF, SEATS, next_unplayed
from scoring import score_hand, BID_VALUES

logger = logging.getLogger(__name__)

app = Flask(__name__)
app.config['SECRET_KEY'] = os.environ.get('FLASK_SECRET_KEY', 'dev-secret-change-me')
JOIN_PASSCODE = os.environ.get('JOIN_PASSCODE', '')

socketio = SocketIO(app, cors_allowed_origins='*', async_mode='eventlet')

# Seat that acts as the scorekeeper — records bids, ends hands, changes target.
SCOREKEEPER = 'N'


# ---------------------------------------------------------------------------
# Module-level helpers
# ---------------------------------------------------------------------------

def _get_room(data: dict):
    """Return the Room for the code in *data*, or None if not found.

    Parameters
    ----------
    data : dict or None
        Event payload from the client.  Expected to contain a 'code' key.

    Returns
    -------
    Room or None
    """
    code = (data or {}).get('code', '').upper()
    return store.get(code)


def _is_game_won(room) -> bool:
    """Return True if either team has reached or exceeded the game target.

    Parameters
    ----------
    room : Room

    Returns
    -------
    bool
    """
    return room.score['NS'] >= room.target or room.score['EW'] >= room.target


def _seat_name(room, seat: str) -> str:
    """Return the player name for *seat*, falling back to the seat letter.

    Parameters
    ----------
    room : Room
    seat : str

    Returns
    -------
    str
    """
    p = room.by_seat().get(seat)
    return p.name if p else seat


def _broadcast_state(room) -> None:
    """Emit a 'state' event to every player in *room* with their own view.

    Parameters
    ----------
    room : Room
    """
    for sid in list(room.players.keys()):
        socketio.emit('state', room.snapshot_for(sid), to=sid)


# ---------------------------------------------------------------------------
# HTTP routes
# ---------------------------------------------------------------------------

@app.route('/sw.js')
def sw():
    return send_from_directory(app.static_folder, 'sw.js', mimetype='application/javascript')


@app.route('/manifest.json')
def manifest():
    return send_from_directory(app.static_folder, 'manifest.json', mimetype='application/manifest+json')


@app.route('/')
def lobby():
    error = request.args.get('error')
    return render_template('lobby.html', passcode_required=bool(JOIN_PASSCODE), error=error)


@app.post('/create')
def create_room():
    if JOIN_PASSCODE and request.form.get('passcode') != JOIN_PASSCODE:
        return render_template('lobby.html', passcode_required=True, error='Wrong passcode.'), 403
    name = (request.form.get('name') or '').strip() or 'Player'
    session['name'] = name
    room = store.create()
    return redirect(url_for('room_view', code=room.code))


@app.post('/join')
def join_room_form():
    if JOIN_PASSCODE and request.form.get('passcode') != JOIN_PASSCODE:
        return render_template('lobby.html', passcode_required=True, error='Wrong passcode.'), 403
    name = (request.form.get('name') or '').strip() or 'Player'
    code = (request.form.get('code') or '').strip().upper()
    room = store.get(code)
    if not room:
        return render_template('lobby.html', passcode_required=bool(JOIN_PASSCODE), error=f'Room {code} not found.'), 404
    if not room.open_seats():
        return render_template('lobby.html', passcode_required=bool(JOIN_PASSCODE), error=f'Room {code} is full — please start a new one.'), 403
    session['name'] = name
    return redirect(url_for('room_view', code=code))


@app.route('/room/<code>')
def room_view(code):
    code = code.upper()
    room = store.get(code)
    if not room:
        return redirect(url_for('lobby', error=f'Room {code} not found — it may have expired.'))
    if not room.open_seats():
        return render_template('lobby.html', passcode_required=bool(JOIN_PASSCODE),
                               error=f'Room {code} is full — please start a new one.'), 403
    name = session.get('name', 'Player')
    return render_template('game.html', code=code, name=name)


# ---------------------------------------------------------------------------
# Socket.IO event handlers
# ---------------------------------------------------------------------------

@socketio.on('hello')
def on_hello(data):
    code = (data or {}).get('code', '').upper()
    name = (data or {}).get('name', 'Player')
    room = store.get(code)
    if not room:
        emit('error_msg', {'msg': 'Room not found'})
        logger.warning('hello: room not found for code %r (sid=%s)', code, request.sid)
        return
    room.players[request.sid] = Player(sid=request.sid, name=name)
    join_room(code)
    emit('state', room.snapshot_for(request.sid))
    emit('seats_update', {'seats': {s: p.name for s, p in room.by_seat().items()},
                          'open_seats': room.open_seats()},
         to=code)


@socketio.on('take_seat')
def on_take_seat(data):
    room = _get_room(data)
    seat = (data or {}).get('seat')
    if not room or seat not in SEATS:
        return
    if seat in {p.seat for p in room.players.values() if p.seat}:
        emit('error_msg', {'msg': f'Seat {seat} taken'})
        return
    p = room.players.get(request.sid)
    if not p:
        return
    p.seat = seat
    # If this fills the room and no dealer chosen yet, spin for first dealer.
    seated = room.by_seat()
    if len(seated) == 4 and room.dealer is None:
        room.dealer = random.choice(SEATS)
        socketio.emit('first_dealer', {
            'seat': room.dealer,
            'seats': {s: pl.name for s, pl in seated.items()},
        }, to=room.code)
    _broadcast_state(room)


@socketio.on('redeal')
def on_redeal(data):
    room = _get_room(data)
    if not room:
        return
    if len(room.by_seat()) < 4:
        emit('error_msg', {'msg': 'Need 4 players seated to redeal.'})
        return
    if room.bid:
        emit('error_msg', {'msg': 'A bid is already set — end the hand to start a new one.'})
        return
    if room.trick or room.tricks_taken['NS'] > 0 or room.tricks_taken['EW'] > 0:
        emit('error_msg', {'msg': 'Cards have already been played — cannot redeal.'})
        return
    dealer_name = _seat_name(room, room.dealer)
    deal_new_hand(room)
    socketio.emit('sound', {'name': 'shuffle'}, to=room.code)
    socketio.emit('info_msg', {'msg': f'{dealer_name} is redealing — no bid.'}, to=room.code)
    _broadcast_state(room)


@socketio.on('deal')
def on_deal(data):
    room = _get_room(data)
    if not room:
        return
    if len(room.by_seat()) < 4:
        emit('error_msg', {'msg': 'Need 4 players seated to deal.'})
        return
    seat = room.seat_of(request.sid)
    if room.dealer and seat != room.dealer:
        dealer_name = _seat_name(room, room.dealer)
        emit('error_msg', {'msg': f"Only the dealer ({dealer_name}) can deal."})
        return
    deal_new_hand(room)
    socketio.emit('sound', {'name': 'shuffle'}, to=room.code)
    _broadcast_state(room)


@socketio.on('play_card')
def on_play_card(data):
    """Handle a player attempting to play a card to the current trick.

    Validates: player is seated, card is in hand, hasn't already played this
    trick, kitty has been discarded, and it is this player's turn.  On success,
    removes the card from hand, adds it to the trick, and advances to_play.
    """
    room = _get_room(data)
    cid = (data or {}).get('card_id')
    if not room:
        return
    seat = room.seat_of(request.sid)
    if not seat:
        return
    hand = room.hands.get(seat, [])
    idx = next((i for i, c in enumerate(hand) if card_id(c) == cid), -1)
    if idx < 0:
        return
    if seat in room.trick:
        emit('error_msg', {'msg': "You've already played to this trick."})
        return
    # bidder has collected kitty: 10 original cards + 5 kitty = 15 total
    if not room.bid or room.kitty or len(room.hands.get(room.bid['seat'], [])) > 10:
        emit('error_msg', {'msg': "Waiting on the kitty to be discarded."})
        return
    if room.to_play and room.to_play != seat:
        turn_name = _seat_name(room, room.to_play)
        emit('error_msg', {'msg': f"It's {turn_name}'s turn to play."})
        return
    card = hand.pop(idx)
    room.trick[seat] = card
    room.to_play = next_unplayed(seat, room.trick)
    socketio.emit('sound', {'name': 'playcard'}, to=room.code)
    _broadcast_state(room)


@socketio.on('recall_card')
def on_recall_card(data):
    room = _get_room(data)
    if not room:
        return
    seat = room.seat_of(request.sid)
    if not seat or seat not in room.trick:
        return
    card = room.trick.pop(seat)
    room.hands.setdefault(seat, []).append(card)
    room.to_play = seat
    _broadcast_state(room)


@socketio.on('take_trick')
def on_take_trick(data):
    """Handle a player claiming the completed trick for their team.

    Validates: player is seated and trick has all four cards.  Increments the
    team's trick count, archives the trick for review/undo, and sets the trick
    winner as the next lead.
    """
    room = _get_room(data)
    if not room:
        return
    seat = room.seat_of(request.sid)
    if not seat:
        emit('error_msg', {'msg': 'You must be seated to take a trick.'})
        return
    team = TEAM_OF[seat]
    if len(room.trick) != 4:
        emit('error_msg', {'msg': 'Trick is not complete yet.'})
        return
    room.tricks_taken[team] = room.tricks_taken.get(team, 0) + 1
    room.last_trick = dict(room.trick)
    room.last_trick_taker = team
    room.last_trick_winner_seat = seat
    room.trick = {}
    room.to_play = seat  # trick winner leads next
    socketio.emit('sound', {'name': 'taketrick'}, to=room.code)
    _broadcast_state(room)


@socketio.on('undo_take_trick')
def on_undo_take_trick(data):
    room = _get_room(data)
    if not room:
        return
    if not room.last_trick or not room.last_trick_taker:
        emit('error_msg', {'msg': 'Nothing to undo.'})
        return
    if room.trick:
        emit('error_msg', {'msg': 'A new trick has already started — can\'t undo.'})
        return
    team = room.last_trick_taker
    room.tricks_taken[team] = max(0, room.tricks_taken.get(team, 0) - 1)
    room.trick = dict(room.last_trick)
    room.last_trick = {}
    room.last_trick_taker = None
    room.last_trick_winner_seat = None
    room.to_play = None  # trick is full again; waiting for take-trick decision
    _broadcast_state(room)


@socketio.on('set_bid')
def on_set_bid(data):
    """Record the winning bid chosen by the scorekeeper.

    Only the scorekeeper (SCOREKEEPER seat) may call this.  The bid may be
    changed before the kitty is collected; once the bidder has picked up the
    kitty the bid is locked.  Sets to_play to None as a transition state —
    the bidder must collect and discard the kitty before play can begin.
    """
    room = _get_room(data)
    seat = (data or {}).get('seat')
    tricks = (data or {}).get('tricks')
    suit = (data or {}).get('suit')
    if not room or seat not in SEATS or (tricks, suit) not in BID_VALUES:
        emit('error_msg', {'msg': 'Invalid bid.'})
        logger.warning('set_bid: invalid bid data=%r (sid=%s)', data, request.sid)
        return
    caller = room.seat_of(request.sid)
    if caller != SCOREKEEPER:
        emit('error_msg', {'msg': f'Only the scorekeeper ({SCOREKEEPER}) can record the bid.'})
        logger.warning('set_bid: non-scorekeeper %r attempted to set bid (sid=%s)', caller, request.sid)
        return
    was_no_bid = room.bid is None
    if not was_no_bid:
        bidder = room.bid['seat']
        if len(room.hands.get(bidder, [])) > 10 or room.discarded:
            emit('error_msg', {'msg': 'Bid is locked — the kitty has already been collected.'})
            return
    room.bid = {'seat': seat, 'tricks': tricks, 'suit': suit, 'value': BID_VALUES[(tricks, suit)]}
    # to_play = None is a transition state: bidder must collect the kitty before play begins.
    room.to_play = None
    _broadcast_state(room)


@socketio.on('clear_bid')
def on_clear_bid(data):
    room = _get_room(data)
    if not room:
        return
    if room.seat_of(request.sid) != SCOREKEEPER:
        emit('error_msg', {'msg': f'Only the scorekeeper ({SCOREKEEPER}) can reset the bid.'})
        return
    if not room.bid:
        return
    if len(room.hands.get(room.bid['seat'], [])) > 10 or room.discarded:
        emit('error_msg', {'msg': 'Bid is locked — the kitty has already been collected.'})
        return
    room.bid = None
    room.to_play = None
    _broadcast_state(room)


@socketio.on('collect_kitty')
def on_collect_kitty(data):
    room = _get_room(data)
    if not room:
        return
    if not room.bid:
        emit('error_msg', {'msg': 'No bid set yet.'})
        return
    seat = room.seat_of(request.sid)
    if seat != room.bid['seat']:
        emit('error_msg', {'msg': 'Only the winning bidder can collect the kitty.'})
        return
    if not room.kitty:
        emit('error_msg', {'msg': 'Kitty already collected.'})
        return
    room.hands.setdefault(seat, []).extend(room.kitty)
    room.kitty = []
    # to_play = None is a transition state: bidder must discard before play begins.
    room.to_play = None
    socketio.emit('sound', {'name': 'deal'}, to=room.code)
    _broadcast_state(room)


@socketio.on('discard')
def on_discard(data):
    """Handle the winning bidder discarding exactly 5 cards after collecting the kitty.

    Validates: bid is set, caller is the winning bidder, exactly 5 card IDs
    provided, bidder currently holds more than 10 cards (has the kitty).  On
    success, removes the specified cards from hand, stores them in
    room.discarded, and sets to_play to the bidder (they lead the first trick).
    """
    room = _get_room(data)
    card_ids = (data or {}).get('card_ids', [])
    if not room:
        return
    if not room.bid:
        emit('error_msg', {'msg': 'No bid set — cannot discard yet.'})
        return
    seat = room.seat_of(request.sid)
    if seat != room.bid['seat']:
        emit('error_msg', {'msg': 'Only the winning bidder can discard.'})
        return
    if not isinstance(card_ids, list) or len(card_ids) != 5:
        emit('error_msg', {'msg': 'Must discard exactly 5 cards.'})
        return
    hand = room.hands.get(seat, [])
    if len(hand) <= 10:
        emit('error_msg', {'msg': 'Nothing to discard.'})
        return
    used_indices = set()
    for cid in card_ids:
        idx = next((i for i, c in enumerate(hand)
                    if card_id(c) == cid and i not in used_indices), -1)
        if idx < 0:
            emit('error_msg', {'msg': 'Card not in hand.'})
            logger.warning('discard: card %r not found in hand for seat %r (sid=%s)', cid, seat, request.sid)
            return
        used_indices.add(idx)
    room.discarded = [hand[i] for i in used_indices]
    for i in sorted(used_indices, reverse=True):
        hand.pop(i)
    room.to_play = seat  # bidder leads the first trick
    _broadcast_state(room)


@socketio.on('recall_discards')
def on_recall_discards(data):
    room = _get_room(data)
    if not room:
        return
    seat = room.seat_of(request.sid)
    if not room.bid or seat != room.bid['seat']:
        emit('error_msg', {'msg': 'Only the winning bidder can recall discards.'})
        return
    if not room.discarded:
        emit('error_msg', {'msg': 'No discards to recall.'})
        return
    if room.trick or room.tricks_taken['NS'] > 0 or room.tricks_taken['EW'] > 0:
        emit('error_msg', {'msg': 'Too late — a card has already been played.'})
        return
    recalled_ids = [card_id(c) for c in room.discarded]
    room.hands.setdefault(seat, []).extend(room.discarded)
    room.discarded = []
    room.to_play = None
    emit('discards_recalled', {'card_ids': recalled_ids})
    _broadcast_state(room)


@socketio.on('review_discards')
def on_review_discards(data):
    room = _get_room(data)
    if not room:
        return
    seat = room.seat_of(request.sid)
    if not room.bid or seat != room.bid['seat']:
        emit('error_msg', {'msg': 'Only the winning bidder can review discards.'})
        return
    if not room.discarded:
        emit('error_msg', {'msg': 'No discards to review.'})
        return
    if room.trick or room.tricks_taken['NS'] > 0 or room.tricks_taken['EW'] > 0:
        emit('error_msg', {'msg': 'Too late — a card has already been played.'})
        return
    emit('discards_view', {'cards': room.discarded})


@socketio.on('end_hand')
def on_end_hand(data):
    """Score the completed hand, update totals, rotate the dealer, and check for a game win.

    Only the scorekeeper (SCOREKEEPER seat) may call this.  Applies score
    deltas from score_hand(), appends to history, calls room.reset_hand() to
    wipe per-hand state, rotates the dealer, then broadcasts.  If either team
    has reached the target, emits a 'game_won' event.
    """
    room = _get_room(data)
    bidder_tricks_taken = (data or {}).get('bidder_tricks_taken')
    if not room or not room.bid:
        emit('error_msg', {'msg': 'No bid set for this hand.'})
        return
    if room.seat_of(request.sid) != SCOREKEEPER:
        emit('error_msg', {'msg': f'Only the scorekeeper ({SCOREKEEPER}) can end the hand.'})
        logger.warning('end_hand: non-scorekeeper attempted (sid=%s)', request.sid)
        return
    if not isinstance(bidder_tricks_taken, int) or not 0 <= bidder_tricks_taken <= 10:
        emit('error_msg', {'msg': 'Bidder tricks must be 0..10.'})
        return
    bidder_team = TEAM_OF[room.bid['seat']]
    deltas = score_hand(room.bid['tricks'], room.bid['suit'], bidder_team, bidder_tricks_taken)
    room.score['NS'] += deltas['NS']
    room.score['EW'] += deltas['EW']
    room.history.append({
        'dealer': room.dealer,
        'bid': room.bid,
        'bidder_team': bidder_team,
        'bidder_tricks_taken': bidder_tricks_taken,
        'delta': deltas,
        'totals': dict(room.score),
    })
    # Rotate dealer before resetting hand state (reset_hand clears bid which we still need above).
    room.dealer = SEATS[(SEATS.index(room.dealer) + 1) % 4] if room.dealer else 'S'
    room.reset_hand()
    _broadcast_state(room)
    if _is_game_won(room):
        winner = 'NS' if room.score['NS'] >= room.target else 'EW'
        seats_map = {s: p.name for s, p in room.by_seat().items()}
        socketio.emit('game_won', {
            'winner': winner,
            'scores': dict(room.score),
            'seats': seats_map,
        }, to=room.code)


@socketio.on('new_game')
def on_new_game(data):
    room = _get_room(data)
    if not room:
        return
    room.score = {'NS': 0, 'EW': 0}
    room.history = []
    room.reset_hand()
    seated = list(room.by_seat().keys())
    room.dealer = random.choice(seated) if seated else None
    _broadcast_state(room)
    if room.dealer:
        seats_map = {s: p.name for s, p in room.by_seat().items()}
        socketio.emit('first_dealer', {'seat': room.dealer, 'seats': seats_map}, to=room.code)


@socketio.on('lay_down')
def on_lay_down(data):
    room = _get_room(data)
    if not room:
        return
    seat = room.seat_of(request.sid)
    if not seat:
        emit('error_msg', {'msg': 'You must be seated to lay down.'})
        return
    if not room.bid:
        emit('error_msg', {'msg': 'No bid set — cannot lay down yet.'})
        return
    cards = room.hands.get(seat, [])
    if not cards:
        emit('error_msg', {'msg': 'You have no cards to lay down.'})
        return
    room.laid_down[seat] = list(cards)
    _broadcast_state(room)


@socketio.on('recall_lay_down')
def on_recall_lay_down(data):
    room = _get_room(data)
    target_seat = (data or {}).get('seat')
    if not room:
        return
    caller = room.seat_of(request.sid)
    if target_seat and caller == SCOREKEEPER:
        seat = target_seat                          # scorekeeper dismissing any seat
    elif target_seat and target_seat in room.laid_down:
        seat = target_seat                          # player recalling own hand (handles reconnect)
    elif caller and caller in room.laid_down:
        seat = caller                               # normal path: caller recalling their own
    else:
        return
    del room.laid_down[seat]
    socketio.emit('hand_recalled', {'seat': seat}, to=room.code)  # belt-and-suspenders clear
    _broadcast_state(room)


@socketio.on('review_last_trick')
def on_review_last_trick(data):
    room = _get_room(data)
    if not room:
        return
    emit('last_trick', {
        'last_trick': room.last_trick,
        'taker': room.last_trick_taker,
        'can_undo': bool(room.last_trick_taker) and not room.trick,
    })


@socketio.on('set_target')
def on_set_target(data):
    room = _get_room(data)
    target = (data or {}).get('target')
    if not room:
        return
    seat = room.seat_of(request.sid)
    if seat != SCOREKEEPER:
        emit('error_msg', {'msg': 'Only the scorekeeper can change the game target.'})
        return
    if target not in (500, 1000):
        return
    room.target = target
    _broadcast_state(room)


@socketio.on('disconnect')
def on_disconnect():
    room = store.remove_player(request.sid)
    if room:
        _broadcast_state(room)


if __name__ == '__main__':
    socketio.run(app, host='0.0.0.0', port=int(os.environ.get('PORT', 5000)), debug=True)
