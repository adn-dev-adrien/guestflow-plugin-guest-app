/**
 * PrepareStayCard — the home's « Préparer votre séjour » card and its sheet of lists (specs/guest-app/guest-app-prepare-stay.md rule 6). Every word is the server's
 * (`/me` → `prepareStay`: `{ eyebrow, title, text, action, sections: [{ key, title, lines }] }`), so it works offline from the cached `/me`. The sheet is its own
 * export: the home mounts it with its other sheets, outside the reorderable cards.
 *
 * Props: `card` (`/me.prepareStay`), `onOpen` ; `PrepareStaySheet`: `card`, `open`, `onClose`.
 */
import { Fragment } from 'react';
import BottomSheet from './BottomSheet';

export default function PrepareStayCard({ card, onOpen }) {
  if (!card) return null;
  return (
    <section className="bedscard" aria-label={card.title}>
      <em className="eb">{card.eyebrow}</em>
      <p className="txt">{card.title}</p>
      {card.text ? <p className="hint">{card.text}</p> : null}
      <button type="button" className="btn" onClick={onOpen}>{card.action}</button>
    </section>
  );
}

export function PrepareStaySheet({ card, open, onClose }) {
  if (!card) return null;
  return (
    <BottomSheet open={open} onClose={onClose} labelledBy="prepare-title">
      <h3 id="prepare-title">{card.title}</h3>
      {card.sections.map((section) => (
        <Fragment key={section.key}>
          <h4 className="preph">{section.title}</h4>
          {/* eslint-disable-next-line react/no-array-index-key */}
          <ul className="preplist">{section.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
        </Fragment>
      ))}
    </BottomSheet>
  );
}
