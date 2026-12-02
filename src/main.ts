import './style.css';
import './wait.css';
import { within } from './wait';

/**
 * Entry point. The inline script in index.html has already decided who gets what: visitors who
 * want motion and have WebGL 2 get the `live` class, and everyone else gets prints (`still`),
 * which need no script at all.
 */
const root = document.documentElement;

if (root.classList.contains('live')) {
  // The film is a separate download, so that visitors who get the prints never fetch it.
  // If it fails for any reason, they get the prints too.
  import('./stage')
    .then(({ startFilm }) => startFilm())
    .catch((error) => {
      root.className = 'still';
      if (import.meta.env.DEV) console.error(error);
    });

  // The first screen's type is cut in as soon as it can be set in its own face (or after 2.5 seconds, whichever is first).
  const faces = [document.fonts.load('500 40px "Stack Sans Notch Variable"'), document.fonts.load('400 16px "Stack Sans Text Variable"')];
  void within(2500, Promise.all(faces)).then(() => {
    if (!root.classList.contains('live')) return;
    root.classList.add('typed');
    // Arriving partway down, or at a chapter, there is no cover to cut the type into.
    if (scrollY > innerHeight * 0.3 || location.hash.length > 1) return;
    document.querySelectorAll('#cover .pin').forEach((pin) => pin.classList.add('on'));
    document.querySelectorAll('#cover .cut').forEach((passage) => passage.classList.add('in'));
  });
}
