# Talka for Samsung TV

A modified copy of [Auger](https://github.com/threadalus/Auger-Tizen) v1.40.0 (AGPL-3.0-or-later, with Auger's PLATFORM-EXCEPTION.md), modified
from December 2026 on. It is not made or supported by the Auger project. If you give the app to someone else, give them this source too.

The name and logo are Talka's own (`assets/brand/render.mjs` draws them). Some technical names stay as they were:

- The app's ID on the TV (`AugerTv001.Auger`). A new ID would be a second app on the TV with its own sign-in. For the same reason it cannot sit
  beside Auger: installing one replaces the other.
- What the app calls itself to Silo (`X-Silo-Client: Auger`), stored keys, file names and code names. That also keeps merges from Auger simple.

Auger's own updater is off (`src/platform.ts` passes neither `openUpdateStore` nor `installUpdate`): it fetches Auger's releases, which would
put the original in Talka's place. Versions are 2.<Auger's minor>.<ours>, so 2.40.1 is built on Auger 1.40. They are above Auger's, because
Apps2Samsung compares them by the shared app ID and offers the higher one as an update.

Problem reports are off (`problemReports` in `src/platform.ts`): Auger's go to its developer as public issues, and this is not their app.
The branch `smooth-home` holds only the fixes, without the name.

What is different, all with Performance Mode off and the look unchanged:

- Home's backdrop is read, cropped, faded and sampled for its colours in a worker (`src/heroArtWorker.ts`), not while the remote is being answered.
- The page colours blend on one small canvas (`HeroWash` in `src/ui/heroBackdrop.ts`) instead of two full-screen pictures.
- Continue Watching no longer draws full-size backdrops on small cards.
- A focused Settings row changes colour but no longer grows by 1.2%, which fixed the row stretching over its neighbours on a QE65QN95C.
- Moving between Home's rows scrolls once and slides the rows there on their own layers (`glide` in `src/ui/skylineScroll.ts`), so work on the page cannot hold a frame up.
- The page colours reach the screen as finished bitmaps, so a colour change no longer repaints the whole page.
- A focused card's ring, shadow and caption glow appear at once instead of fading over 0.12 s. The card still grows smoothly.
- Home is built once when a profile is opened. The badge settings, and the badges of Continue Watching, are kept on the TV from the last visit
  (`presentationSettings.ts`, `homeEnrichment.ts`); a new answer changes the badges on the cards already there (`refreshCardBadges`), and rows
  that come back the same from the server are left alone.
- Card pictures on Home are shown between moves, five at a time and those on screen first (`src/ui/artworkQueue.ts`), so pictures that are still
  loading do not hold the rows up. Large ones are shrunk one at a time, a backdrop is not read while the rows slide, and Home asks Silo for its
  300 px posters instead of the 500 px ones. Only a picture that is on screen fades in.
- A library's grid keeps rows far off screen undrawn (`src/ui/farRows.ts`), so scrolling through hundreds of titles stays as quick as the first
  screens. The next page of titles goes in between two moves, and posters appear in the same small batches as on Home.
- The bundle for Tizen 8 and later is minified, because the TV compiles it at every start. The legacy bundle is unchanged. A stack trace from a
  TV shows short names; build with `minify: false` in `scripts/build.mjs` to read one.
- Home's rows are kept while a title is open (`keptRows` in `src/ui/browseViews.ts`) and put back on return. A row is built again only when its
  titles or the look of its cards changed, or a picture in it failed. The rows around the old place are drawn first (`restOnReturn`).
- Libraries are read ahead while Home or a library page rests (`readAhead` in `src/ui/browse.ts`): Movies, Shows and Browse open on their titles
  instead of an empty page that waits for Silo. Anything that makes a page stale drops what was read.
- Home's saved copy is written only when it changed, and two seconds after the last press (`whenCalm`), not after every title that is read:
  storage and the protected store hold up the whole interface. Removing something refused or signed out still happens at once.
- An answer in which only the artwork signatures are new keeps the cards on screen (`src/ui/steadyRows.ts`).
- The copy of a page that fades out holds only the cards that were on screen (`copyShown` in `src/ui/browseFocus.ts`).
- Settings > Support & About > Record Freezes, off by default (`src/freezeLog.ts`): the TV's own measure of where the app stood still. Nothing is sent.
- `src/ui/titleAhead.ts`: a title is read while the remote rests on its card, so its page opens full. The page is also drawn once on opening instead of twice.
- At launch the profile page waits up to 30 seconds for the network or a starting server before it shows an error, and the profiles then
  appear by themselves once Silo answers (`load` in `src/ui/profiles.ts`). Auger gives up after about 3 seconds.
- No `:has()` rule asks about `data-focus` (a 1.28 rule did): every control carries it, so opening one of the top menu's lists restyled all of Home.
- A move between Home's rows that a new answer interrupts goes on from where it was (`resumeGlide` in `src/ui/skylineScroll.ts`).
