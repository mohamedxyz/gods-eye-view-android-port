/**
 * The fonts the app bundles (src/ui/fonts/), and where they come from.
 * `npm run fonts` (scripts/fetch-fonts.mjs) downloads them from Google Fonts
 * and writes their stylesheet.
 */

/**
 * The glyphs the icon font carries. A glyph it lacks does not draw a box: the
 * ligature never forms and the element shows the literal word, so
 * src/materialSymbolsSubset.test.mjs fails when a source names one that is not
 * in the font file. Add it here and run `npm run fonts`.
 */
export const ICON_NAMES = Object.freeze(
  `
  add adjust ads_click air airline_seat_recline_normal align_horizontal_left
  align_horizontal_right arrow_downward arrow_drop_down arrow_forward
  arrow_left arrow_right arrow_upward auto_awesome bolt bug_report cancel
  category check_circle chevron_left chevron_right close close_fullscreen
  cloud cloud_off content_copy crop_square cyclone dark_mode delete directions
  directions_boat directions_car directions_walk draw earthquake east eco edit
  egg_alt emergency_home error factory filter_list flag flare flight foggy
  gesture grid_view handyman history hourglass_empty info keep label layers
  layers_clear left_panel_close left_panel_open light_mode link local_airport
  local_fire_department location_city location_off location_on map more_horiz
  more_vert movie my_location navigation near_me newspaper normal on
  open_in_full open_in_new palette partly_cloudy_day pause pedal_bike pentagon
  pest_control pets photo_camera picture_in_picture_alt play_arrow play_circle
  progress_activity public question_mark radar radio radio_button_checked
  radio_button_unchecked rainy raven refresh replay restart_alt
  right_panel_close right_panel_open rocket_launch satellite_alt schedule
  search set_meal settings skip_next skip_previous star streetview sunny
  swap_vert thunderstorm timeline traffic train travel_explore tune umbrella
  upload upload_file videocam view_in_ar view_list visibility visibility_off
  volume_off volume_up warning water_drop weather_snowy zoom_in_map
`
    .trim()
    .split(/\s+/),
);

/**
 * The text families, by their Google Fonts query and the scripts bundled.
 * Browsers download only the files whose characters a page shows.
 */
export const TEXT_FONTS = Object.freeze([
  {
    family: 'JetBrains Mono',
    weights: '300..700',
    subsets: [
      'latin',
      'latin-ext',
      'cyrillic',
      'cyrillic-ext',
      'greek',
      'vietnamese',
    ],
  },
  {
    family: 'Inter',
    weights: '300..600',
    subsets: [
      'latin',
      'latin-ext',
      'cyrillic',
      'cyrillic-ext',
      'greek',
      'greek-ext',
      'vietnamese',
    ],
  },
  // These two lead the monospace stack of their languages (rtl.css), so their
  // Latin letters show too.
  {
    family: 'Noto Sans Arabic',
    weights: '400..700',
    subsets: ['arabic', 'latin', 'latin-ext'],
  },
  {
    family: 'Noto Sans Hebrew',
    weights: '400..700',
    subsets: ['hebrew', 'latin', 'latin-ext'],
  },
]);

const GOOGLE_CSS = 'https://fonts.googleapis.com/css2';

/** Google's stylesheet for every text family. */
export const GOOGLE_TEXT_CSS = `${GOOGLE_CSS}?${TEXT_FONTS.map(
  ({ family, weights }) =>
    `family=${family.replaceAll(' ', '+')}:wght@${weights}`,
).join('&')}&display=swap`;

/** Google's stylesheet for the icon font, cut to ICON_NAMES. */
export const GOOGLE_ICON_CSS = `${GOOGLE_CSS}?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20,400,0,0&icon_names=${[...ICON_NAMES].sort().join(',')}`;

const BUNDLED_LINK = '<link rel="stylesheet" href="/src/ui/fonts/fonts.css" />';

/**
 * Loads the fonts from Google instead of the bundle: for the MCP panel, which
 * would fetch each bundled file through a tool call.
 */
export function googleFontsPlugin() {
  return {
    name: 'google-fonts',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!html.includes(BUNDLED_LINK))
          throw new Error('index.html no longer links the bundled fonts');
        return html.replace(
          BUNDLED_LINK,
          [GOOGLE_TEXT_CSS, GOOGLE_ICON_CSS]
            .map(
              (href) =>
                `<link rel="stylesheet" href="${href.replaceAll('&', '&amp;')}" />`,
            )
            .join('\n  '),
        );
      },
    },
  };
}
