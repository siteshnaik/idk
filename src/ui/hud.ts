import type { Hud, SimEvent, WorldState } from '../shared/contracts';
import { TICK_HZ } from '../shared/constants';
import { createChronicle } from './chronicle';

export interface HudActions {
  /** Flips the sound and resolves to whether it is now on. */
  toggleSound(): Promise<boolean>;
  /** The visitor had sound on last time; it returns with their first tap or key. */
  soundWanted?: boolean;
  skip(): void;
  restart(): void;
  saveDrawing(): void;
  /** Optional: "Keep shining" was chosen, so the view may leave the drawing. */
  keep?(): void;
}

const HOLD = 5, GAP = 7, FADE = 0.7;
/** The drawing is looked at for this long before any buttons appear. */
const BUTTONS_AFTER = 3;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '', ...kids: Node[]) => {
  const el = document.createElement(tag);
  el.className = className; el.append(...(text ? [text] : []), ...kids);
  return el;
};
const button = (className: string, text: string, click: () => void) => {
  const b = make('button', className, text);
  b.type = 'button'; b.addEventListener('click', click);
  return b;
};

/** The words over the drawing. They never credit the visitor with lines the villagers added. */
export function revealLine(s: WorldState): string {
  if (s.emblem?.kind === 'still') return 'We kept a place for you. We drew the rest.';
  if (s.emblem?.kind === 'rosette' || s.path.strokes.some((k) => k.ceremonial)) return 'We remembered every step. We drew the rest.';
  return s.stats.panics >= 4 ? 'We remembered every step. It took all of us.' : 'We remembered every step.';
}

export function createHud(root: HTMLElement, actions: HudActions): Hud {
  const abort = new AbortController();
  const touch = matchMedia('(hover: none) and (pointer: coarse)').matches;

  const heading = make('h1', '', 'They think you\u2019re the sun');
  const hint = make('p', '');
  const title = make('div', 'sun-title sun-text', '', heading, hint);
  const line = make('p', 'sun-line sun-text');
  line.setAttribute('role', 'status'); line.setAttribute('aria-live', 'polite');

  const soundLabel = make('span', '', 'Sound off');
  const sound = button('sun-sound', '', () => void flipSound());
  sound.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="12" r="4.6"/><path class="sun-waves" d="M15.5 8.5a5 5 0 0 1 0 7M18.6 5.5a9.2 9.2 0 0 1 0 13"/><path class="sun-cross" d="M16 9l6 6M22 9l-6 6"/></svg>';
  sound.append(soundLabel);

  const ask = make('dialog', 'sun-ask');
  const question = make('p', '', 'This island will be forgotten. Begin again?');
  question.id = 'sun-question'; ask.setAttribute('aria-labelledby', question.id);
  const stay = button('', 'Stay', () => ask.close());
  stay.autofocus = true;
  ask.append(question, make('div', '', '', button('sun-forget', 'Begin again', () => { ask.close(); actions.restart(); }), stay));

  const end = make('div', 'sun-end is-hidden', '',
    button('sun-main', 'Keep shining', shine),
    button('', 'Save the drawing', () => actions.saveDrawing()),
    button('', 'Begin a new island', () => ask.showModal()));
  end.setAttribute('role', 'group'); end.setAttribute('aria-label', 'What next');

  const again = button('sun-again is-hidden', 'Your drawing', () => { kept = false; });

  const hud = make('div', 'sun-hud', '', title, line, end, sound, again, ask);
  root.append(hud);

  let chronicle: ReturnType<typeof createChronicle> | null = null;
  let state: WorldState | null = null;
  let clock = 0, stamp = performance.now(), idle = 0;
  let titled = true, titleGone = Infinity, busy = false;
  let hideAt = Infinity, wipeAt = Infinity, nextAt = 0, askedAt = 0;
  let ending = false, kept = false, open = false;

  function shine() { show(false); kept = true; actions.keep?.(); }
  async function flipSound() {
    if (busy) return;
    busy = true;
    let isOn = false;
    try { isOn = await actions.toggleSound(); } catch { /* sound could not start, so it stays off */ }
    busy = false;
    sound.classList.toggle('is-on', isOn); soundLabel.textContent = isOn ? 'Sound on' : 'Sound off';
  }
  function show(on: boolean) {
    if (open === on) return;
    open = on;
    end.classList.toggle('is-hidden', !on);
    if (on) return;
    // Focus must not vanish with the buttons.
    if (end.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    say('');
  }
  function say(text: string) {
    if (!text) { line.classList.remove('is-shown'); hideAt = Infinity; wipeAt = clock + FADE; nextAt = clock + FADE + GAP; return; }
    line.textContent = text; line.classList.add('is-shown'); wipeAt = Infinity;
  }
  const revealing = (s: WorldState) => s.phase === 'lanterns' || s.phase === 'rise' || s.phase === 'drawing';

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || ask.open) return;
    if (e.code === 'KeyM') void flipSound();
    else if (e.code === 'Escape' && state) {
      if (revealing(state)) actions.skip();
      else if (open) shine();
      else if (state.phase === 'after') kept = false; // the choices come back
    }
  }, { signal: abort.signal });

  if (actions.soundWanted) {
    const first = new AbortController(), on = { signal: first.signal };
    abort.signal.addEventListener('abort', () => first.abort());
    const wake = (e: Event) => {
      first.abort();
      const own = e.target instanceof Node && sound.contains(e.target);
      if (!own && !(e instanceof KeyboardEvent && e.code === 'KeyM')) void flipSound();
    };
    window.addEventListener('pointerup', wake, on); window.addEventListener('keydown', wake, on);
  }

  return {
    update(s) {
      state = s;
      const now = performance.now();
      // A hidden tab sends no frames; that gap is not time spent reading.
      clock += Math.min(0.25, (now - stamp) / 1000);
      if (s.phase === 'dawn') idle += Math.min(0.25, (now - stamp) / 1000);
      stamp = now;

      if (!chronicle) {
        chronicle = createChronicle(s.seed);
        hint.textContent = s.visit > 1 ? 'You came back.' : touch ? 'Drag slowly. They\u2019re new.' : 'Move slowly. They\u2019re new.';
      }
      chronicle.observe(s, idle);
      if (titled && s.phase !== 'dawn') { titled = false; titleGone = clock + 1.2; title.classList.add('is-hidden'); nextAt = clock + 3; }

      again.classList.toggle('is-hidden', !kept || s.phase !== 'after');
      const ended = s.phase === 'hold' || s.phase === 'after';
      if (revealing(s) && !ending) { if (line.classList.contains('is-shown')) say(''); show(false); kept = false; }
      if (ended && !ending && !kept && s.emblem) {
        ending = true; hud.classList.add('is-ending'); say(revealLine(s)); hideAt = Infinity;
      }
      if (ending && !open && !kept && (s.phase === 'after' || (s.tick - s.phaseTick) / TICK_HZ > BUTTONS_AFTER)) show(true);
      if (ending && (kept || !ended)) { ending = false; show(false); wipeAt = clock + FADE; }

      if (clock >= hideAt) say('');
      if (clock >= wipeAt) { wipeAt = Infinity; line.textContent = ''; hud.classList.toggle('is-ending', ending); }
      if (ending || open || clock < nextAt || clock < askedAt || (!titled && clock < titleGone) || line.textContent) return;
      askedAt = clock + 0.25;
      const text = chronicle.next(s);
      if (text) { say(text); hideAt = clock + HOLD; nextAt = Infinity; }
    },
    event(e: SimEvent) { if (state) chronicle?.event(e, state); },
    dispose() { abort.abort(); hud.remove(); },
  };
}
