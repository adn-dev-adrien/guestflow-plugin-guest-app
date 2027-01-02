# Cleaning priced at the guest's platform fee, sold in the guest app when the stay lacks it

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestFlow`: rules 1-5, 8 |
| **Branch** | `feature/sas-cleaning-platform-price` |
| **Created** | 2026-12-26 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Since 2026-10-26 the Gîte's Airbnb listing bills a cleaning fee of **122 €** (80 € ménage + 22.92 € for the
checkout chores an Airbnb guest no longer does, grossed up by Airbnb's 15.5 % host fee —
`specs/platforms/airbnb-no-checkout-chores.md` §1). The recipe stores it per property, as a net, in
`properties.platformCleaningFees` (`specs/pricing/tariff-recipe-platform-cleaning-fee.md`); the « Plateformes »
grid grosses it up with the commission read at that moment (`propertiesModel.platformPrices`).

Airbnb stays booked **before** that date carry no cleaning. Their guest can only buy it on site, and every place
that sells it prices the core's cleaning option at the lodging's catalogue price — **80 €** at the Gîte, the price
of every other channel — so an Airbnb guest of the old policy pays 42 € less than one who booked after the change
(found on 2026-12-26, reservation HMN2HQHJAQ, booked 2026-10-24):
- the arrival SAS offer (`getSasUpsellOptions().cleaning`);
- the guest app's shop, which can already sell it once per stay (`specs/guest-app/guest-app.md` rule 115) but
  does not: the cleaning option has no « Vendu dans l'app » row (`guest_app_items`), so the guest never sees it.

Rule 115 also only knows a cleaning carried as the catalogue option: a stay whose cleaning is a custom line
(« Frais de ménage (Airbnb) », written by the Airbnb intake) or included by the lodging's default would be offered
a second one.

## 2. Goal

A guest whose stay does not include the cleaning can buy it in the guest app, and wherever it is bought (app,
arrival SAS, fiche) a guest of a platform that bills a cleaning fee pays that platform's price (122 € for an
Airbnb guest at the Gîte).

## 3. Functional rules

### Guest app shop

6. **The cleaning is sold in the shop**: the operator switches « Vendu dans l'app » on for the cleaning option
   in Studio (data, no code — rule 115). Done by Adrien after the merge (or by Claude on his go).
7. **Hidden when the stay already has it** (amends rule 115, which greyed it): the shop does not list the
   cleaning when the stay already has a cleaning — `isCleaningSoldForReservation` (a catalogue cleaning line, a
   custom line named « ménage », the lodging's default offered cleaning) or an order of it that stands. A quote or
   an order of it then still answers `unavailable` « Déjà prévu pour votre séjour » (409 `ITEM_UNAVAILABLE`), so a
   stale screen never sells a second one.
**Edge cases:**
- Malformed `platformCleaningFees` JSON → catalogue price (as `platformPrices` treats it).
- Platform with a fee but a 0 % commission → gross = net, whole euro up.
- Reservation with no platform (direct) → catalogue price.
- Demo stay of the guest app → catalogue price (no platform).

---

## 4. Architecture

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/guest-app/sellable.js` | T | Rule 7: a stay that has the cleaning does not list it |
| plugin | `server/src/plugins/guest-app/controllers/shopController.js` | T | Feeds « has the cleaning » (`isCleaningSoldForReservation`) and the stay's cleaning price (`getStayCleaningPrice`, applied to every cleaning article of the lodging, as the engine does) to the shop; the shop read drops the taken cleaning |
| plugin | `server/src/plugins/guest-app/index.js` | T | The reminder e-mails do not announce the shop for a cleaning the stay already has |
| plugin tests | `server/src/plugins/guest-app/tests/guest-app-cleaning-once-per-stay.unit.test.js` | T | Rule 7 (custom line, default offered, hidden) and the 122 € quote, a retired cleaning article listed first (7 tests) |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
