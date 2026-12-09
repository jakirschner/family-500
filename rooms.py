"""In-memory room + game state. Single-process (Railway default worker = 1)."""
import random
import string
from dataclasses import dataclass, field
from threading import Lock
from typing import Optional

from deck import deal as deal_deck

SEATS = ('N', 'E', 'S', 'W')
TEAM_OF = {'N': 'NS', 'S': 'NS', 'E': 'EW', 'W': 'EW'}
CLOCKWISE = ('N', 'E', 'S', 'W')


def next_seat(seat: str) -> str:
    """Return the seat immediately clockwise of *seat*.

    Parameters
    ----------
    seat : str
        One of 'N', 'E', 'S', 'W'.

    Returns
    -------
    str
        The next seat in clockwise order, wrapping around.
    """
    return CLOCKWISE[(CLOCKWISE.index(seat) + 1) % 4]


def next_unplayed(seat: str, trick: dict) -> Optional[str]:
    """Return the next clockwise seat that hasn't played to this trick.

    Starting from the seat immediately after *seat*, scan clockwise until a
    seat not present in *trick* is found.  Returns None if all four seats have
    played (trick is complete).

    Parameters
    ----------
    seat : str
        The seat from which to start scanning (usually the seat that just
        played a card).
    trick : dict
        Mapping of seat -> card for cards already played in the current trick.

    Returns
    -------
    str or None
        The next seat that must play, or None if all four have played.
    """
    for i in range(1, 5):
        s = CLOCKWISE[(CLOCKWISE.index(seat) + i) % 4]
        if s not in trick:
            return s
    return None


def _new_code() -> str:
    """Generate a random 4-letter uppercase room code."""
    return ''.join(random.choices(string.ascii_uppercase, k=4))


@dataclass
class Player:
    """A connected player (one browser tab / socket connection).

    Attributes
    ----------
    sid : str
        Socket.IO session ID for this connection.
    name : str
        Display name chosen by the player.
    seat : str or None
        The seat ('N', 'E', 'S', 'W') this player has taken, or None if they
        are still in the lobby waiting area.
    """
    sid: str
    name: str
    seat: Optional[str] = None


@dataclass
class Room:
    """All state for one game room.

    Per-hand state (hands, trick, bid, etc.) is wiped between hands.
    Cross-hand state (score, history, dealer) persists until a new game.

    Attributes
    ----------
    code : str
        4-letter room code, uppercase.
    players : dict
        Mapping of sid -> Player for every connected socket in the room.
    hands : dict
        Mapping of seat -> list[card] for the current deal.
    kitty : list
        The 5-card kitty for the current deal.  Empty after the winning bidder
        collects it.
    trick : dict
        Cards played in the current trick, keyed by seat.
    last_trick : dict
        A copy of the previous completed trick (seat -> card), used for review
        and undo.
    last_trick_taker : str or None
        'NS' or 'EW' — the team that took the last trick.  Used for undo.
    tricks_taken : dict
        Running trick counts for the current hand: {'NS': int, 'EW': int}.
    dealer : str or None
        Seat of the current dealer.  Rotates clockwise after each hand.
    score : dict
        Cumulative game scores: {'NS': int, 'EW': int}.
    history : list
        Hand-by-hand scoring log.  Each entry is a dict summarising the hand.
    bid : dict or None
        The current contract.  Expected keys:
            'seat'   (str)  — seat of the winning bidder, e.g. 'S'
            'tricks' (int)  — number of tricks bid (6-10)
            'suit'   (str)  — trump suit, e.g. 'H', 'NT', 'MD'
            'value'  (int)  — point value from BID_VALUES lookup
        None when no bid has been recorded yet.
    to_play : str or None
        The seat whose turn it currently is to play a card.  None signals a
        transition state where normal card-play is not yet permitted (e.g.
        bidder must collect/discard the kitty before the first lead).
    hand_id : int
        Increments by 1 on every deal.  Clients use this as a one-shot trigger
        so that popup animations (e.g. "first dealer" spinner) fire exactly once
        per hand, even after a reconnect.
    discarded : list
        The winning bidder's discards for the current hand (5 cards).
    laid_down : dict
        Cards a player has voluntarily shown face-up: seat -> list[card].
    last_trick_winner_seat : str or None
        The specific seat (not team) that clicked "take trick" last.  Used to
        highlight who won the previous trick in the UI.
    target : int
        Score required to win the game (default 1000).
    """
    code: str
    players: dict = field(default_factory=dict)  # sid -> Player
    hands: dict = field(default_factory=dict)    # seat -> list[card]
    kitty: list = field(default_factory=list)
    trick: dict = field(default_factory=dict)    # seat -> card (current trick on table)
    last_trick: dict = field(default_factory=dict)
    last_trick_taker: Optional[str] = None  # 'NS' or 'EW', for undo
    tricks_taken: dict = field(default_factory=lambda: {'NS': 0, 'EW': 0})
    dealer: Optional[str] = None
    score: dict = field(default_factory=lambda: {'NS': 0, 'EW': 0})
    history: list = field(default_factory=list)  # hand-by-hand scoring log
    bid: Optional[dict] = None  # {'seat': str, 'tricks': int, 'suit': str, 'value': int}
    to_play: Optional[str] = None  # seat whose turn it is to play (None = no active turn)
    # hand_id increments each deal; clients use it for one-shot popups (e.g. dealer spinner).
    hand_id: int = 0
    discarded: list = field(default_factory=list)  # winning bidder's discards (5 cards)
    laid_down: dict = field(default_factory=dict)       # seat -> list[card] (shown face-up)
    last_trick_winner_seat: Optional[str] = None        # seat that clicked take_trick
    target: int = 1000

    def seat_of(self, sid: str) -> Optional[str]:
        """Return the seat for socket *sid*, or None if unseatd or not found.

        Parameters
        ----------
        sid : str
            Socket.IO session ID.

        Returns
        -------
        str or None
        """
        p = self.players.get(sid)
        return p.seat if p else None

    def by_seat(self) -> dict:
        """Return a mapping of seat -> Player for all seated players.

        Returns
        -------
        dict
            Only includes players who have taken a seat (p.seat is not None).
        """
        return {p.seat: p for p in self.players.values() if p.seat}

    def open_seats(self) -> list:
        """Return the list of seats not yet claimed by any player.

        Returns
        -------
        list[str]
            Subset of ('N', 'E', 'S', 'W') that are unoccupied.
        """
        taken = {p.seat for p in self.players.values() if p.seat}
        return [s for s in SEATS if s not in taken]

    def reset_hand(self) -> None:
        """Clear all per-hand state, leaving scores, history, and dealer intact.

        Called by deal_new_hand() and by any event handler that needs to wipe
        hand state without dealing new cards (e.g. on_end_hand, on_redeal).
        Does NOT increment hand_id or rotate the dealer — callers are
        responsible for those when appropriate.
        """
        self.hands = {}
        self.kitty = []
        self.trick = {}
        self.last_trick = {}
        self.last_trick_taker = None
        self.tricks_taken = {'NS': 0, 'EW': 0}
        self.bid = None
        self.to_play = None
        self.discarded = []
        self.laid_down = {}
        self.last_trick_winner_seat = None

    def snapshot_for(self, sid: str) -> dict:
        """Build the public game state dict for a single client.

        Hides other players' hands (each client only sees their own cards).

        Parameters
        ----------
        sid : str
            Socket.IO session ID of the requesting client.

        Returns
        -------
        dict
            JSON-serialisable snapshot of room state tailored to this client.
        """
        my_seat = self.seat_of(sid)
        seat_players = {seat: p.name for seat, p in self.by_seat().items()}
        return {
            'code': self.code,
            'my_seat': my_seat,
            'my_team': TEAM_OF.get(my_seat) if my_seat else None,
            'seats': seat_players,
            'open_seats': self.open_seats(),
            'dealer': self.dealer,
            'scorekeeper': 'N',
            'my_hand': self.hands.get(my_seat, []) if my_seat else [],
            'hand_counts': {s: len(self.hands.get(s, [])) for s in SEATS},
            'trick': self.trick,
            'tricks_taken': self.tricks_taken,
            'score': self.score,
            'history': self.history,
            'bid': self.bid,
            'to_play': self.to_play,
            'hand_id': self.hand_id,
            'kitty_size': len(self.kitty),
            'discards_count': len(self.discarded),
            'laid_down': dict(self.laid_down),
            'last_trick_winner_seat': self.last_trick_winner_seat,
            'target': self.target,
        }


class RoomStore:
    """Thread-safe registry of all active Room objects.

    Uses a Lock for create() and remove_player() where multi-step mutations
    would be unsafe under concurrent access.  get() is a simple dict lookup
    and is protected by the same lock for consistency.
    """

    def __init__(self) -> None:
        self._rooms: dict[str, Room] = {}
        self._lock = Lock()

    def create(self) -> Room:
        """Create a new Room with a unique 4-letter code and return it.

        Before allocating, purges any rooms that have no connected players.
        Tries up to 10 random codes before giving up.

        Returns
        -------
        Room
            The newly created room.

        Raises
        ------
        RuntimeError
            If a unique code could not be allocated after 10 attempts.
        """
        with self._lock:
            empty = [c for c, r in self._rooms.items() if not r.players]
            for c in empty:
                del self._rooms[c]
            for _ in range(10):
                code = _new_code()
                if code not in self._rooms:
                    room = Room(code=code)
                    self._rooms[code] = room
                    return room
            raise RuntimeError('could not allocate room code')

    def get(self, code: str) -> Optional[Room]:
        """Look up a room by its code (case-insensitive).

        Parameters
        ----------
        code : str
            Room code, any case.  An empty or None value returns None.

        Returns
        -------
        Room or None
        """
        with self._lock:
            return self._rooms.get(code.upper() if code else '')

    def remove_player(self, sid: str) -> Optional[Room]:
        """Remove a player by socket ID from whatever room they are in.

        Parameters
        ----------
        sid : str
            Socket.IO session ID of the disconnecting player.

        Returns
        -------
        Room or None
            The room the player was removed from, or None if not found in any
            room.
        """
        with self._lock:
            for room in self._rooms.values():
                if sid in room.players:
                    del room.players[sid]
                    return room
        return None


store = RoomStore()


def deal_new_hand(room: Room) -> None:
    """Deal a fresh hand to all seats and increment the hand counter.

    Calls room.reset_hand() to wipe all per-hand state, then deals new cards
    and increments hand_id.  Does NOT rotate the dealer — the caller is
    responsible for dealer rotation (e.g. on_end_hand) or for leaving the
    dealer unchanged (e.g. on_redeal).

    Parameters
    ----------
    room : Room
        The room to deal into.  Modified in place.
    """
    room.reset_hand()
    hands, kitty = deal_deck()
    room.hands = hands
    room.kitty = kitty
    room.hand_id += 1
    # dealer is chosen by spinner when 4th seat is taken, and rotates on end_hand.
    # deal_new_hand does NOT rotate.
