# Changelog

What changed for players in each release. For the full technical history, see
`git log`.

## [0.6.0] - 2026-12-17

### Changed

- Clients now pay according to your database and karma, as their popup
  already showed. A full database pays more, low karma pays less.
- Buying slots costs the price shown on the card, which is cheaper than
  before for some projects. Buying a contact or project no longer adds a free
  batch of profiles. Both now match the original game.
- Buying slots no longer gives 1 XP, as in the original game.
- Collected profiles can no longer exceed the population of your cities.
- While energy is full, the timer to the next point waits. After you spend
  energy, the first point now takes the full interval to come back.
- The leaderboard keeps the right order even when players' clocks differ.
- The game is about 200 KB smaller, and the updates it sends to the chat are
  much smaller in a late game. Update the app on all your devices.

### Fixed

- Two quick actions in a row no longer lose costs, energy or rewards, and the
  same card can no longer be charged twice.
- Upgrading data points now pays out, and upgrades that unlock new data
  points actually deliver them.
- Playing on two devices with the same account no longer rolls your game
  back when updates arrive late, twice or out of order. If you did play on
  both at once, a short warning now says so.
- Mission rewards now level you up, and "new items unlocked" messages now
  appear.
- Swipes now scroll the Missions and Leaderboard tabs and popup content on
  phones, and map zoom and flick-panning animate smoothly again.
- Popups now fit a phone held sideways: the close and action buttons were off
  screen.
- Opening one popup over another no longer leaves the old one stuck on
  screen, and the map no longer keeps panning after the window loses focus.
- The "New!" ribbon on data points now goes away once you have seen them.
- Cables and timers are sharp on high-resolution screens.
- The game no longer uses CPU and battery while idle.
- Smaller fixes: a perp that followed the mouse after a quick click, the
  energy countdown on hover, the "goal complete" effect replaying, and missing
  "not enough cash" and "no energy" hints.

## [0.5.0] - 2026-10-14

### Added

- Try the game in your browser at
  [experintellia.github.io/data_dealer](https://experintellia.github.io/data_dealer/),
  with no messenger needed.

### Changed

- "Highscore" is now called "Leaderboard" ("Bestenliste" in German).

### Fixed

- Fixed a security hole: a chat member with a specially crafted display name
  could run code in other players' games when they opened the leaderboard.
- Malformed or tampered game updates from other chat members are now ignored
  instead of corrupting or freezing the game.
- Karma incidents can no longer be dodged by closing and reopening the app.
- Buying karma now levels you up when it lands exactly on the next level, and
  power-ups no longer push karma above 100.
- Some popups and messages showed up twice.
- Requirement lists now also show tokens you have none of yet.
- Locked pushers now say they need all of the listed providers, instead of
  "either … or", which wrongly suggested one was enough.
- Fixed layout problems on phones: the conveyor belt scale on Firefox and
  Android, the new-contact and new-items cards overflowing, the squashed
  empty buy popup, and overlong names on the leaderboard.

## [0.4.0] - 2026-06-18

### Fixed

- Karma works again: collecting from a perp can cost karma, so karma can go
  negative and karma incidents happen as in the original game.
- Dialog buttons no longer get cut off on iPhone and iPad messengers.
- App text is no longer accidentally selected while playing; descriptions and
  input fields stay selectable.

## [0.3.0] - 2026-06-16

- First release.
