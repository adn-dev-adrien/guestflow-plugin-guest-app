/**
 * The screens guest-app builds for every place subject (specs/guest-app/guest-app-studio-subject-interface.md rules 3-5): Modules (the module catalogue filtered by the subject's
 * `modules.offered`), Infos (the « Application » section — in the app or not, the home photo — then the provider's own sections), and the Livret / Boutique / Domotique screens the
 * subject's `capabilities` name. A subject never redefines these; it only opts in and adds sections of its own (`screens: [{ key: 'infos', sections }]`).
 */

const stayModules = require('../modules');
const bathModules = require('../bathModules');

const HOME_SECTION_DESCRIPTION = 'Glisser pour changer l’ordre des tuiles. Un module coupé disparaît de l’app, sans tuile grisée.';

const cataloguePerKind = (kind) => (kind === 'session' ? bathModules : stayModules);

const fill = (template, frame) => String(template || '').replace('{name}', frame.name);

function applicationSections(subject) {
  const one = subject.label.one;
  const app = subject.application || {};
  const hero = app.hero || { label: 'Photo d’accueil', ratio: '4:5' };
  const nameLink = app.nameLink || null;
  const description = app.description || {
    on: `Ses clients ouvrent l’app avec leur lien de séjour ou le QR du ${one}.`,
    off: `Coupée : le QR du ${one} ne mène plus à l’app.`,
  };
  return [
    {
      key: 'enabled',
      title: app.title || `Application clients pour ce ${one}`,
      description,
      toggle: 'enabled',
      offNote: app.offNote || null,
      fields: [{ key: 'enabled', type: 'switch', label: (frame) => fill(app.toggleLabel || `Application clients pour {name}`, frame) }],
    },
    {
      key: 'presentation',
      title: 'Présentation',
      fields: [
        ...(nameLink ? [{
          key: 'name',
          type: 'readOnly',
          label: 'Nom',
          help: nameLink.help,
          link: { label: nameLink.label, to: nameLink.to },
          read: (frame) => frame.name,
        }] : []),
        {
          key: 'heroMediaId',
          type: 'media',
          label: hero.label,
          help: hero.help || null,
          props: { ratio: hero.ratio, helperText: hero.help || null, emptyLabel: 'Aucune photo' },
        },
      ],
    },
  ];
}

const PREPARE_LINE = Object.freeze([
  { key: 'fr', type: 'text', label: 'Français', constraints: { required: true, maxLength: 200 } },
  { key: 'en', type: 'text', label: 'English', constraints: { maxLength: 200 } },
]);

// specs/guest-app/guest-app-prepare-stay.md rule 13 — each list alone in its section: the Studio's `rows` then draws the section's card itself.
const prepareList = (key, title) => ({
  key: `prepare-${key}`,
  title,
  fields: [{
    key: `prepareStay.${key}`, type: 'rows', label: title, rows: { max: 20, fields: PREPARE_LINE, addLabel: 'Ajouter', removeLabel: 'Retirer la ligne', emptyNote: 'Aucune ligne.' },
  }],
});

const prepareScreen = () => ({
  key: 'arrivee',
  title: 'Avant l’arrivée',
  icon: 'clock',
  save: 'bar',
  preview: 'home',
  sections: [{
    key: 'prepare-card',
    title: (frame) => `« Préparer votre séjour » à ${frame.name}`,
    description: 'La carte de l’accueil et ses listes. Sans aucune ligne, pas de carte ; elle se coupe dans « Modules ». Une ligne sans anglais est lue en français.',
    fields: [
      {
        key: 'prepareStay.daysBefore', type: 'number', label: 'Afficher à partir de (jours avant)', help: 'Vide : dès la réservation.', constraints: { min: 1, max: 30, step: 1, unit: 'jours' },
      },
      {
        key: 'prepareStay.hoursBefore', type: 'number', label: 'Retirer (heures avant l’arrivée)', help: 'Vide : 2 heures.', constraints: { min: 0, max: 24, step: 1, unit: 'heures' },
      },
      { key: 'prepareStay.intro', type: 'bilingualText', label: 'Phrase de la carte', constraints: { maxLength: 200 } },
    ],
  }, prepareList('onSite', 'Sur place'), prepareList('toBring', 'À emporter'), prepareList('goodToKnow', 'Bon à savoir')],
});

/** The screens of a place subject, in the Studio's order: provider sections merged into Infos, provider screens after the built-in ones. */
function placeScreens(subject) {
  const one = subject.label.one;
  const catalogue = cataloguePerKind(subject.card.kind);
  const capabilities = subject.capabilities || [];
  const provided = subject.screens || [];
  const providedInfos = provided.filter((s) => s.key === 'infos').flatMap((s) => s.sections);
  const screens = [
    {
      key: 'modules',
      title: 'Modules',
      icon: 'modules',
      save: 'bar',
      preview: 'home',
      sections: [{
        key: 'modules',
        title: (frame) => `Ce que voient les clients de ${frame.name}`,
        description: HOME_SECTION_DESCRIPTION,
        fields: [{
          key: 'modules', type: 'moduleList', label: 'Modules', catalogue, offFor: `ce ${one}`,
        }],
      }],
    },
    {
      key: 'infos',
      title: subject.label.infosTitle || `Infos du ${one}`,
      icon: 'info',
      save: 'bar',
      preview: 'home',
      sections: [...applicationSections(subject), ...providedInfos],
    },
    // A bath session (« Mon bain ») has no such card (specs/guest-app/guest-app-prepare-stay.md rule 11).
    ...(subject.card.kind === 'session' ? [] : [prepareScreen()]),
  ];
  if (capabilities.includes('booklet')) {
    screens.push({
      key: 'livret',
      title: 'Livret',
      icon: 'booklet',
      save: 'immediate',
      preview: 'page',
      sections: [{
        key: 'livret',
        title: null,
        description: (frame) => (frame.scope < 0
          ? `Les pages du livret que voient les clients de ce ${one} : comment venir, stationnement, vestiaire et douche, règles du bain, contacts. Ce sont les pages de la bibliothèque du livret, partagées avec les logements.`
          : `L’ordre est propre à chaque ${one}. Glisser pour le changer.`),
        fields: [{ key: 'booklet', type: 'bookletPages', label: 'Livret' }],
      }],
      actions: [{
        key: 'publish',
        label: 'Publier',
        icon: 'check',
        color: 'success',
        tooltip: (frame) => `Publier le livret de ${frame.name}`,
        disabled: (frame) => frame.deps.models.booklet().lodgingBooklet(frame.scope).upToDate,
      }],
    });
  }
  if (capabilities.includes('shop')) {
    screens.push({
      key: 'boutique',
      title: 'Boutique',
      icon: 'shop',
      save: 'bar',
      preview: 'shop',
      sections: [{
        key: 'boutique',
        title: null,
        description: (frame) => `Les articles liés à ${frame.name} dans GuestFlow. Un article touché règle sa vente dans l’app ; le prix, le titre et le stock se modifient dans GuestFlow.`,
        fields: [{ key: 'items', type: 'shopItems', label: 'Boutique' }],
      }],
    });
  }
  if (capabilities.includes('smartHome')) {
    screens.push({
      key: 'domotique',
      title: 'Domotique',
      icon: 'smartHome',
      save: 'bar',
      preview: 'smartHome',
      sections: [{
        key: 'home-blocks',
        title: (frame) => `Ce que voient les clients de ${frame.name}`,
        description: 'Glisser pour changer l’ordre des blocs. Un bloc coupé n’apparaît pas ; la page entière n’existe que pendant le séjour, et seulement si le module Domotique est allumé.',
        fields: [{ key: 'blocks', type: 'homeBlocks', label: 'Domotique' }],
      }],
    });
  }
  provided.filter((s) => s.key !== 'infos').forEach((s) => screens.push({
    key: s.key, title: s.title || s.key, icon: s.icon || 'info', save: s.save || 'bar', preview: s.preview || null, savedMessage: s.savedMessage, sections: s.sections, actions: s.actions || [],
  }));
  return screens;
}

/** The screens of a non-place subject (the establishment): its own, with the defaults of rule 6. */
const ownScreens = (subject) => (subject.screens || []).map((s) => ({
  key: s.key, title: s.title || s.key, icon: s.icon || 'info', save: s.save || 'bar', preview: s.preview || null, savedMessage: s.savedMessage, sections: s.sections, actions: s.actions || [],
}));

const screensOf = (subject) => (subject.group === 'places' ? placeScreens(subject) : ownScreens(subject));

module.exports = { screensOf };
