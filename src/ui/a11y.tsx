/** @jsxRuntime automatic */
// Accessibility building blocks (ADR-066). Patterns follow Astryx
// (https://github.com/meta/astryx, MIT): Stepper, useAnnounce and Toast. They are rebuilt
// here without its StyleX runtime and no Astryx code is copied. Styles: src/ui/a11y.css.
import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { t } from '../i18n';

export type StepState = 'done' | 'current' | 'next';
export const stepState = (index: number, current: number): StepState =>
  index < current ? 'done' : index === current ? 'current' : 'next';

/**
 * Numbered progress through a fixed sequence. The state of each step is in words for
 * screen readers ("Completed", "Current step"), not only in the tick or the colour.
 * `className` and `numClassName` keep a screen's own look (for example `gc-steps`).
 */
export function Stepper({
  label,
  steps,
  current,
  className = 'stepper',
  numClassName = 'stepper-num',
}: {
  label: string;
  steps: readonly string[];
  current: number;
  className?: string;
  numClassName?: string;
}) {
  return (
    <ol className={className} aria-label={label}>
      {steps.map((name, i) => {
        const state = stepState(i, current);
        return (
          <li
            key={name}
            data-state={state === 'current' ? 'active' : state}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className={numClassName} aria-hidden="true">
              {state === 'done' ? <Check size={14} /> : i + 1}
            </span>
            <span>{name}</span>
            <span className="visually-hidden">
              {state === 'done' ? t('Completed') : state === 'current' ? t('Current step') : ''}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** "Step 2 of 5: Travellers", for announcing a step change. */
export const stepAnnouncement = (steps: readonly string[], current: number) =>
  t('Step {n} of {total}: {name}')
    .replace('{n}', String(current + 1))
    .replace('{total}', String(steps.length))
    .replace('{name}', steps[current] ?? '');

// One polite live region for the whole page, created on first use so no shell change is
// needed. Clearing then setting the text on the next frame makes repeats announce again.
let region: HTMLElement | null = null;
function liveRegion() {
  if (region?.isConnected) return region;
  region = document.createElement('div');
  region.className = 'visually-hidden';
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.dataset.announcer = '';
  document.body.append(region);
  return region;
}
export function announce(message: string) {
  if (typeof document === 'undefined' || !message) return;
  const el = liveRegion();
  el.textContent = '';
  requestAnimationFrame(() => {
    el.textContent = message;
  });
}

/** Announce `message` whenever `key` changes after the first render. */
export function useAnnounce(message: string, key: unknown) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    announce(message);
    // Keyed on `key` only: the message follows it, and edits to the message alone are noise.
  }, [key]);
}

/**
 * A short confirmation that floats above the content and goes by itself. Only for news that
 * is also visible elsewhere or needs no action (WCAG 2.2.1): never errors or decisions.
 * It stays while hovered or focused, has a close button, and is announced politely.
 */
export function showToast(message: string, { ms = 6000 }: { ms?: number } = {}) {
  if (typeof document === 'undefined' || !message) return;
  let host = document.querySelector<HTMLElement>('.toast-region');
  if (!host) {
    host = document.createElement('div');
    host.className = 'toast-region';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.append(host);
  }
  const toast = document.createElement('div');
  toast.className = 'toast';
  const text = document.createElement('span');
  text.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', t('Dismiss'));
  close.textContent = '×';
  toast.append(text, close);
  host.append(toast);
  let timer = 0;
  const remove = () => {
    window.clearTimeout(timer);
    toast.remove();
  };
  const arm = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(remove, ms);
  };
  close.addEventListener('click', remove);
  for (const pause of ['mouseenter', 'focusin'])
    toast.addEventListener(pause, () => window.clearTimeout(timer));
  for (const resume of ['mouseleave', 'focusout']) toast.addEventListener(resume, arm);
  arm();
  return remove;
}
