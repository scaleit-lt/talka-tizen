# This copy of Auger

A personal, modified copy of [Auger](https://github.com/threadalus/Auger-Tizen) v1.23.0 (AGPL-3.0-or-later). It is not made or supported by the
Auger project. Modified in December 2026. If you give it to someone else, give them this source too and rename the app (TRADEMARK.md).

What is different, all with Performance Mode off and the look unchanged:

- Home's backdrop is read, cropped, faded and sampled for its colours in a worker (`src/heroArtWorker.ts`), not while the remote is being answered.
- The page colours blend on one small canvas (`HeroWash` in `src/ui/heroBackdrop.ts`) instead of two full-screen pictures.
- Continue Watching no longer draws full-size backdrops on small cards.
- A focused Settings row changes colour but no longer grows by 1.2%, which is the likely cause of the row stretching over its neighbours on a QE65QN95C.
