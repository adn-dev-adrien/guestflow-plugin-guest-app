// specs/plugins/plugin-repositories.md rule 6b in GuestFlow — a migration production has run is never renamed, reordered nor deleted: under another name it
// would run again. A new migration goes at the end, here too.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MIGRATIONS } = require('../migrations');

const NAMES = [
  'guest_app_tables_v1',
  'guest_orders_counter_floor_v5',
  'release_floor_v4_32_0',
  'guest_orders_preorder_checked_v1',
  'guest_bed_assignments_v1',
  'guest_overflow_links_v1',
  'guest_arrival_times_departure_v1',
  'guest_ev_charging_v1',
  'guest_estate_map_v1',
  'guest_app_views_v1',
  'guest_ev_charge_request_v1',
  'guest_game_library_v1',
  'guest_home_cards_v1',
];

test('the migrations are the published ones, in order', () => {
  assert.deepEqual(MIGRATIONS.map((m) => m.name), NAMES);
});
