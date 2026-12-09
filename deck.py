"""Build and deal a 45-card 500 deck.

The 500 deck is a standard 52-card deck with all 2s and 3s removed (44 cards),
plus one Joker, for 45 cards total. After dealing 10 cards to each of the four
seats (N, E, S, W), the remaining 5 cards form the kitty.
"""
import random
from typing import Optional

SUITS = ['S', 'C', 'D', 'H']
RANKS = ['4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']

JOKER = {'suit': 'JOKER', 'rank': 'JOKER'}

# Number of cards dealt face-down into the kitty each hand.
KITTY_SIZE = 5


def card_id(card: dict) -> str:
    """Return a compact string identifier for a card, e.g. 'AH' or 'JOKERJOKE R'.

    Parameters
    ----------
    card : dict
        A card dict with keys 'rank' and 'suit'.

    Returns
    -------
    str
        The concatenated rank and suit, e.g. '10S', 'JH', 'JOKERJOKE R'.
    """
    return f"{card['rank']}{card['suit']}"


def build_deck() -> list[dict]:
    """Return an unshuffled 45-card 500 deck.

    Builds all rank/suit combinations from SUITS x RANKS (44 cards), then
    appends one Joker for a total of 45 cards.

    Returns
    -------
    list[dict]
        List of card dicts, each with 'suit' and 'rank' keys.
    """
    cards = [{'suit': s, 'rank': r} for s in SUITS for r in RANKS]
    # Use JOKER.copy() to avoid all cards sharing the same mutable dict object.
    cards.append(JOKER.copy())
    return cards


def shuffled_deck(rng: Optional[object] = None) -> list[dict]:
    """Return a freshly shuffled 45-card deck.

    Parameters
    ----------
    rng : optional
        A random-module-compatible object with a ``shuffle`` method.
        Defaults to the standard ``random`` module when None.

    Returns
    -------
    list[dict]
        A shuffled list of 45 card dicts.
    """
    deck = build_deck()
    (rng or random).shuffle(deck)
    return deck


def deal(rng: Optional[object] = None) -> tuple[dict, list]:
    """Deal 10 cards to each of the four seats and return the kitty.

    Cards are dealt one at a time in N/E/S/W order, as in a real deal.
    The remaining KITTY_SIZE cards are the kitty.

    Parameters
    ----------
    rng : optional
        A random-module-compatible object with a ``shuffle`` method.
        Defaults to the standard ``random`` module when None.

    Returns
    -------
    tuple[dict, list]
        A 2-tuple of (hands, kitty) where:
        - hands is a dict mapping seat str ('N', 'E', 'S', 'W') to a list of
          10 card dicts.
        - kitty is a list of KITTY_SIZE (5) card dicts.

    Raises
    ------
    ValueError
        If the kitty does not contain exactly KITTY_SIZE cards after dealing
        (indicates a bug in the deck construction or deal logic).
    """
    deck = shuffled_deck(rng)
    hands = {seat: [] for seat in ('N', 'E', 'S', 'W')}
    for i in range(10):
        for seat in ('N', 'E', 'S', 'W'):
            hands[seat].append(deck.pop())
    kitty = deck
    if len(kitty) != KITTY_SIZE:
        raise ValueError(
            f"Kitty should have {KITTY_SIZE} cards after dealing, got {len(kitty)}"
        )
    return hands, kitty
