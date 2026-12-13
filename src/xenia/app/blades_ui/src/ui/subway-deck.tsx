import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { BladeDef } from "./blade";
import { BladeMenu, TrayPill, type MenuItem } from "./blade-menu";
import { DeckLegend, HideMenu, Player, type DeckLegendEntry } from "./channel-deck";
import { Glyph, GlyphDefs } from "./glyph";
import { isDashboardKey } from "./keys";
import { getPreferences, usePreferences } from "./preferences";
import { loadSounds, playSound, switchSound } from "./sound";
import { toggleTheme, useTheme } from "./theme";
import { Toast } from "./toast";
import { FolderEditor } from "./folder-editor";
import { Acknowledgements } from "./acknowledgements";
import { PicturePicker } from "./picture-picker";
import { Achievements } from "./achievements";
import { ManageContent } from "./manage-content";
import { GamePatches } from "./game-patches";
import { getNative, send, SHOWN_EVENT, type NativeState, type RecentTitle } from "../native";
import { GAME_LIBRARY, gameLibraryRow } from "../content/home";
import {
  AllGames,
  GAME_OPTIONS_EVENT,
  getLibrarySort,
  nextLibrarySort,
  openAllGames,
  sorted,
  sortLegend,
  titleOf,
  useLibrarySort
} from "./all-games";
import { closeSubBlade } from "./sub-blade";
import { t } from "../i18n";

/* ==========================================================================
   The Subway theme: the same blades as pages, under a row of their names,
   as the console's 2011 dashboard set out its own.

     the names    every blade's name across the top, the current one
                  bright; they slide along when the current one would be
                  past the edge
     Home         its cards (home.tsx's cardsHome) as a grid of square green
                  tiles: three small ones to a column, All games large and
                  showing a wall of the games (or, as System > Game list
                  chooses, its icon); the arrows move between them, past
                  the last column to the next page. A does what A does on
                  the row; on a row with nothing to do it opens Home's own
                  menu at that row, its pane's actions ready. X in All
                  games opens a game's options; B in them goes back to the
                  library's list, which Y sorts.
     the others   the blade's own menu (blade-menu.tsx) and its pane, on the
                  page itself; ← → go to the next page, B back to Home
     LB RB        the page before or after, from anywhere (gamepad.ts sends
                  them as Page Up and Page Down)

   Everything else is the blades' own: the sub-blades (restyled in
   subway.css), the toast, the sounds, Y for day and night, the dashboard
   key and Guide to hide it, and deep links (#graphics opens that page,
   #system/theme at that row, #home/game-folders Home's menu there).
   ========================================================================== */

// --- The tiles ----------------------------------------------------------------------

/* The console's own home page at 1280 x 720 (its offline layout
   template, and a screenshot for where the grid starts): tiles 174 x 130,
   4 apart, three to a column from (231, 182), the large one 640 x 398.
   subway.css sizes everything in --u, a hundredth of the frame's width. */
const PX_PER_U = 12.8;
const TILE_W = 174;
const TILE_H = 130;
const GAP = 4;
const GRID_H = 3 * TILE_H + 2 * GAP;
const BIG_W = 640;
/** How far right a tile may reach before the grid slides along: the right
    edge of the player's picture, from the grid's left edge. */
const GRID_SHOWN = 1187 - 231;
/** The tile drawn large. */
const BIG = "all-games";

type Slot = { x: number; y: number; w: number; h: number; big: boolean };

/** Where each of Home's cards goes: the first three small ones in a column,
    then the large one, then the rest three to a column. */
function tileSlots(items: MenuItem[]): Slot[] {
  const slots: Slot[] = [];
  const small = items.map((_, at) => at).filter((at) => items[at].id !== BIG);
  const big = items.findIndex((item) => item.id === BIG);
  let x = 0;
  const column = (ats: number[]) => {
    ats.forEach((at, row) => {
      slots[at] = { x, y: row * (TILE_H + GAP), w: TILE_W, h: TILE_H, big: false };
    });
    x += TILE_W + GAP;
  };
  column(small.slice(0, 3));
  if (big >= 0) {
    slots[big] = { x, y: 0, w: BIG_W, h: GRID_H, big: true };
    x += BIG_W + GAP;
  }
  for (let at = 3; at < small.length; at += 3) column(small.slice(at, at + 3));
  return slots;
}

/** The tile an arrow goes to from tile `from`: the nearest one past its
    edge that way, the nearer it is in line the better. -1 if none. */
function neighbour(slots: Slot[], from: number, dx: number, dy: number): number {
  const a = slots[from];
  if (!a) return -1;
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  let best = -1;
  let bestScore = Infinity;
  slots.forEach((b, at) => {
    if (at === from) return;
    const past =
      dx > 0 ? b.x >= a.x + a.w - 1 : dx < 0 ? b.x + b.w <= a.x + 1 : dy > 0 ? b.y >= a.y + a.h - 1 : b.y + b.h <= a.y + 1;
    if (!past) return;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;
    const along = dx ? (bx - ax) * dx : (by - ay) * dy;
    const across = dx ? Math.abs(by - ay) : Math.abs(bx - ax);
    const score = along + across * 2;
    if (score < bestScore) {
      best = at;
      bestScore = score;
    }
  });
  return best;
}

const u = (px: number) => `calc(var(--u) * ${(px / PX_PER_U).toFixed(3)})`;

/** The wall on All games: 7 x 5 thumbnails, tilted, enough to cover the
    tile. */
const WALL_COLUMNS = 7;
const WALL_ROWS = 5;

/** The games on the wall, row by row: the most recently played first, round
    again when there are fewer games than places. Each row starts further
    along the list than the one above (with 12 games, 0-6, then 2-8, then
    4-10...), so a short list doesn't line up in columns; with enough games
    for every place, each row simply goes on where the last one ended. */
function wallOrder(count: number): number[] {
  const step = Math.min(WALL_COLUMNS, Math.max(2, Math.floor(count / WALL_ROWS)));
  return Array.from({ length: WALL_ROWS * WALL_COLUMNS }, (_, at) => {
    const row = Math.floor(at / WALL_COLUMNS);
    return (row * step + (at % WALL_COLUMNS)) % count;
  });
}

/** All games' picture: the games themselves, their icons (or, for a game
    with none yet, its name on a square of green), set out in a tilted
    wall that fades into the tile toward its label. Memoised: moving the
    cursor redraws the tiles, not the wall. */
const GameWall = memo(function GameWall({ games }: { games: RecentTitle[] }) {
  const shown = useMemo(() => {
    const recent = sorted(games, "recent");
    return recent.length ? wallOrder(recent.length).map((at) => recent[at]) : [];
  }, [games]);
  return (
    <span className="subway-wall" aria-hidden="true">
      <span className="subway-wall-grid">
        {shown.map((game, at) =>
          game.icon ? (
            <img key={at} className="subway-wall-cell" src={game.icon} alt="" loading="lazy" decoding="async" />
          ) : (
            <span key={at} className="subway-wall-cell subway-wall-name" data-shade={at % 3}>
              {titleOf(game)}
            </span>
          )
        )}
      </span>
    </span>
  );
});

function Tile({
  item,
  slot,
  focused,
  wall,
  register,
  onPick,
  onPoint
}: {
  item: MenuItem;
  slot: Slot;
  focused: boolean;
  /** Games to show instead of the glyph (All games). */
  wall?: RecentTitle[];
  register: (el: HTMLElement | null) => void;
  /** A click on a tile that is a button: it does what A does. */
  onPick: () => void;
  /** The pointer moved onto the tile, or a click on a tile that is a link
      (the first click puts the cursor on it, the next one follows it). */
  onPoint: () => void;
}) {
  const shared = {
    className: "subway-tile",
    "data-size": slot.big ? "big" : "small",
    "aria-current": focused ? ("true" as const) : undefined,
    tabIndex: focused ? 0 : -1,
    style: { left: u(slot.x), top: u(slot.y), width: u(slot.w), height: u(slot.h) },
    // The cursor follows the mouse, as it does over the blades' rows; only
    // a real move counts, not the grid sliding under a resting pointer.
    onPointerMove: (event: PointerEvent) => {
      if (!focused && (event.movementX || event.movementY)) onPoint();
    }
  };
  const inner = (
    <>
      {wall?.length ? (
        <GameWall games={wall} />
      ) : (
        <span className="subway-tile-art" aria-hidden="true">
          {item.image ? <img className="subway-tile-image" src={item.image} alt="" /> : <Glyph name={item.glyph} />}
        </span>
      )}
      <span className="subway-tile-text">
        <span className="subway-tile-label">{item.label}</span>
        {item.value ? <span className="subway-tile-value">{item.value}</span> : null}
      </span>
    </>
  );
  return item.href ? (
    <a
      ref={register}
      href={item.href}
      {...shared}
      onClick={(event) => {
        if (focused) playSound("select");
        else {
          event.preventDefault();
          onPoint();
        }
      }}
    >
      {inner}
    </a>
  ) : (
    <button ref={register} type="button" {...shared} onClick={onPick}>
      {inner}
    </button>
  );
}

// --- The deck -----------------------------------------------------------------------

/** Home's own menu at a row; `press` opens its pane's actions once they are
    there: "a" (a tile with nothing else to do), "x" (the row's options). */
type Screen = { blade: string; row: string; press?: "a" | "x" };

/** The blade and row a hash names: "#system/theme" → ["system", "theme"]. */
function fromHash(): [string, string] {
  const [blade = "", row = ""] = window.location.hash.replace("#", "").split("/");
  return [blade, row];
}

/** Page Up and Page Down: the keyboard's LB and RB (and the controller's,
    gamepad.ts). */
function pageStep(event: KeyboardEvent): number {
  if (event.key === "PageUp" || event.code === "PageUp") return -1;
  if (event.key === "PageDown" || event.code === "PageDown") return 1;
  return 0;
}

export function SubwayDeck({ blades, state }: { blades: BladeDef[]; state: NativeState }) {
  const theme = useTheme();
  // All games shows the games, or its icon (System > Game list).
  const mosaic = usePreferences().allGamesTile === "mosaic";
  // Every blade but the library, whose screen X in All games opens.
  const pages = useMemo(() => blades.filter((blade) => blade.id !== GAME_LIBRARY), [blades]);
  const [page, setPage] = useState(0);
  const [focus, setFocus] = useState(0);
  // Home's own menu (a card with nothing to do, or a game's options).
  const [screen, setScreen] = useState<Screen | null>(null);
  // Which way the last page change went, for the new page's entrance.
  const [direction, setDirection] = useState<1 | -1>(1);
  // Bumped by a deep link, so the page's menu starts again at its row.
  const [visit, setVisit] = useState(0);
  const [paneOptions, setPaneOptions] = useState<string | undefined>(undefined);
  const [submenu, setSubmenu] = useState(false);
  const tileEls = useRef<(HTMLElement | null)[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [pivotShift, setPivotShift] = useState(0);

  const at = Math.min(page, pages.length - 1);
  const current = pages[at];
  const home = pages[0];
  const tiles = home?.menu ?? [];
  const slots = useMemo(() => tileSlots(tiles), [tiles]);
  const index = Math.min(focus, Math.max(0, tiles.length - 1));
  const menuBlade = screen ? blades.find((blade) => blade.id === screen.blade) : at > 0 ? current : undefined;

  const live = useRef({ blades, pages, page: at, index, slots, screen, state });
  live.current = { blades, pages, page: at, index, slots, screen, state };

  const showPage = useCallback((next: number) => {
    const { pages: all, page: was } = live.current;
    if (next < 0 || next >= all.length) {
      playSound("bump");
      return;
    }
    if (next === was && !live.current.screen) return;
    playSound(switchSound(next));
    setDirection(next >= was ? 1 : -1);
    history.replaceState(null, "", `#${all[next].id}`);
    setScreen(null);
    setPage(next);
  }, []);

  const openScreen = useCallback((item: MenuItem, press?: "a" | "x") => {
    const blade = live.current.pages[0];
    if (!blade) return;
    // blade-menu.tsx puts its cursor on the row a hash names.
    history.replaceState(null, "", `#${blade.id}/${item.id}`);
    playSound("open");
    setScreen({ blade: blade.id, row: item.id, press });
  }, []);

  const closeScreen = useCallback(() => {
    const open = live.current.screen;
    if (!open) return;
    const rows = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(".menu-row") ?? []);
    const left = rows.findIndex((el) => el.dataset.focused === "true");
    playSound("back");
    setScreen(null);
    history.replaceState(null, "", `#${live.current.pages[0].id}`);
    if (open.blade === GAME_LIBRARY) {
      // A game's options go back to the library, at that game.
      const game = sorted(live.current.state.allGames, getLibrarySort())[left];
      setFocus(Math.max(0, live.current.pages[0].menu.findIndex((item) => item.id === BIG)));
      openAllGames(game?.path ?? "");
    } else if (left >= 0) {
      // Back on the tiles, the cursor stands on the row it left.
      setFocus(left);
    }
  }, []);

  // Y in the library's list: the next order, the cursor staying on its
  // game (its row id is the game's, whatever the order).
  const librarySort = useLibrarySort();
  const sortLibrary = useCallback(() => {
    const open = live.current.screen;
    const library = live.current.blades.find((blade) => blade.id === GAME_LIBRARY);
    if (!open || !library || library.menu.length < 2) return;
    const rows = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(".menu-row") ?? []);
    const row = library.menu[rows.findIndex((el) => el.dataset.focused === "true")]?.id ?? open.row;
    // blade-menu.tsx puts its cursor on the row a hash names.
    history.replaceState(null, "", `#${GAME_LIBRARY}/${row}`);
    nextLibrarySort();
    setScreen({ blade: GAME_LIBRARY, row });
  }, []);

  // X in All games: that game's options, on the library's menu.
  useEffect(() => {
    const onOptions = (event: Event) => {
      const row = gameLibraryRow(live.current.state, (event as CustomEvent<string>).detail);
      if (!row) return;
      closeSubBlade();
      setPage(0);
      history.replaceState(null, "", `#${GAME_LIBRARY}/${row}`);
      setScreen({ blade: GAME_LIBRARY, row, press: "x" });
    };
    window.addEventListener(GAME_OPTIONS_EVENT, onOptions);
    return () => window.removeEventListener(GAME_OPTIONS_EVENT, onOptions);
  }, []);

  // A menu took its row from the hash: drop the row again, so a later
  // state update can't put the cursor back on it, and move keyboard focus
  // into the list. A on a tile with nothing else to do, or X on a tile (or
  // in All games), goes on to open the pane once it has something to
  // choose.
  const menuId = menuBlade?.id;
  const press = screen?.press;
  useEffect(() => {
    if (!menuId) return;
    history.replaceState(null, "", `#${menuId}`);
    let tries = 0;
    let frame = 0;
    const openOptions = () => {
      const el = menuRef.current?.querySelector<HTMLElement>('.menu-row[data-focused="true"]');
      const pane = menuRef.current?.querySelector(".menu-detail:not([hidden])");
      if (el && pane?.querySelector('button, a[href], input, [role="slider"]')) {
        el.dispatchEvent(new KeyboardEvent("keydown", { key: press, bubbles: true, cancelable: true }));
      } else if (++tries < 60) frame = window.requestAnimationFrame(openOptions);
    };
    frame = window.requestAnimationFrame(() => {
      // A sub-blade still open keeps keyboard focus; one on its way out
      // (the library, as a game's options open) does not.
      if (document.querySelector(".subblade-layer[data-entered]")) return;
      menuRef.current?.querySelector<HTMLElement>('.menu-row[data-focused="true"]')?.focus({ preventScroll: false });
      if (press) openOptions();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [menuId, screen, press, visit]);

  // Off a menu: a sub-menu it had open can't leave the page thinking one
  // still is.
  useLayoutEffect(() => {
    if (menuId) return;
    document.documentElement.dataset.submenu = "off";
    setSubmenu(false);
    setPaneOptions(undefined);
  }, [menuId]);

  // On the tiles: keyboard focus goes to the one with the cursor, and it
  // hears so, as a row in the list does.
  useLayoutEffect(() => {
    if (menuId) return;
    const el = tileEls.current[index];
    if (el && document.activeElement !== el && !document.querySelector(".subblade-layer")) {
      el.focus({ preventScroll: true });
    }
  }, [menuId, index]);
  useEffect(() => {
    if (!menuId) tiles[index]?.onFocus?.();
  }, [menuId, index, tiles]);

  // The names slide along when the current one would pass the right edge
  // (measured again when the window, and so the type, changes size).
  useLayoutEffect(() => {
    const measure = () => {
      const track = trackRef.current;
      const name = track?.children[at] as HTMLElement | undefined;
      if (!track || !name) return;
      const room = track.parentElement?.clientWidth ?? 0;
      setPivotShift(Math.max(0, name.offsetLeft + name.offsetWidth - room));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [at, pages]);

  useEffect(() => {
    if (getPreferences().sound === "on") void loadSounds();
  }, []);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".menu-row, .pane-button, .tray, .pane-link")) playSound("select");
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Subway has one colour: green, whichever page is showing.
  useEffect(() => {
    document.documentElement.dataset.tone = "green";
  }, []);

  // Deep links: "#graphics" opens that page and "#system/theme" it at that
  // row; "#home/<row>" opens Home's menu there and "#games/<row>" a game's.
  // Each time the app shows the dashboard it starts over where the hash
  // says, on Home's first tile.
  const ids = pages.map((blade) => blade.id).join(" ");
  useEffect(() => {
    const apply = (shown: boolean) => {
      const [id, rowId] = fromHash();
      const { pages: all, blades: every } = live.current;
      if (id === GAME_LIBRARY) {
        const library = every.find((blade) => blade.id === id);
        setPage(0);
        setScreen(rowId && library?.menu.some((item) => item.id === rowId) ? { blade: id, row: rowId } : null);
        return;
      }
      const to = all.findIndex((blade) => blade.id === id);
      if (to < 0) return;
      setPage(to);
      setVisit((was) => was + 1);
      const rowAt = rowId ? all[to].menu.findIndex((item) => item.id === rowId) : -1;
      if (to === 0 && rowAt >= 0) {
        setFocus(rowAt);
        setScreen({ blade: id, row: rowId });
      } else {
        setScreen(null);
        if (shown && to === 0) setFocus(0);
      }
    };
    apply(false);
    const onHash = () => apply(false);
    const onShown = () => apply(true);
    window.addEventListener("hashchange", onHash);
    window.addEventListener(SHOWN_EVENT, onShown);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(SHOWN_EVENT, onShown);
    };
  }, [ids]);

  const activate = useCallback(
    (to: number) => {
      const item = live.current.pages[0]?.menu[to];
      if (!item) return;
      setFocus(to);
      if (item.href) {
        tileEls.current[to]?.click();
      } else if (item.onSelect) {
        playSound("select");
        item.onSelect();
      } else {
        // Nothing to do but what its pane offers: the pane's actions.
        openScreen(item, "a");
      }
    },
    [openScreen]
  );

  const moveTile = useCallback(
    (dx: number, dy: number, repeat: boolean) => {
      const { index: from, slots: all } = live.current;
      const next = neighbour(all, from, dx, dy);
      if (next >= 0) {
        playSound("focus");
        setFocus(next);
      } else if (dx > 0 && !repeat) {
        // Past the last column: the next page.
        showPage(1);
      } else if (!repeat) playSound("bump");
    },
    [showPage]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The key that opened the dashboard closes it too.
      const dashboardKey = String(getNative().cvars.preferences_key?.value ?? "F6");
      if (dashboardKey !== "none" && event.key === dashboardKey) {
        event.preventDefault();
        send({ op: "close" });
        return;
      }
      if (event.defaultPrevented || !isDashboardKey(event)) return;
      const { key } = event;
      const isA = key === "a" || key === "A" || key === "Enter";
      const isB = key === "b" || key === "B";
      const { page: on, screen: open, index: at } = live.current;

      if ((key === "y" || key === "Y") && !event.repeat) {
        // The library's list sorts with Y; everywhere else it is day and
        // night.
        const inSubmenu = document.documentElement.dataset.submenu === "on";
        if (open?.blade === GAME_LIBRARY && !inSubmenu) sortLibrary();
        else toggleTheme();
        return;
      }
      const step = pageStep(event);
      if (step) {
        event.preventDefault();
        if (!event.repeat) showPage(on + step);
        return;
      }

      if (open || on > 0) {
        // blade-menu.tsx has the list; a sub-menu keeps ← →, B and Escape.
        const inSubmenu = document.documentElement.dataset.submenu === "on";
        if (inSubmenu) return;
        if ((key === "ArrowLeft" || key === "ArrowRight") && !open) {
          event.preventDefault();
          if (!event.repeat) showPage(on + (key === "ArrowRight" ? 1 : -1));
        } else if (isB && !event.repeat) {
          event.preventDefault();
          if (open) closeScreen();
          else showPage(0);
        } else if (key === "Escape" && !event.repeat) {
          event.preventDefault();
          if (open) closeScreen();
          else {
            playSound("back");
            send({ op: "close" });
          }
        }
        return;
      }

      if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown") {
        event.preventDefault();
        const dx = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
        const dy = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
        moveTile(dx, dy, event.repeat);
      } else if (isA) {
        event.preventDefault();
        if (!event.repeat) activate(at);
      } else if ((key === "x" || key === "X") && !event.repeat) {
        const item = live.current.pages[0]?.menu[at];
        if (!item?.paneOptions) return;
        event.preventDefault();
        openScreen(item, "x");
      } else if (isB && !event.repeat) {
        // Home is as far back as it goes.
        event.preventDefault();
        playSound("bump");
      } else if (key === "Escape" && !event.repeat) {
        // The keyboard has no Guide button: Escape on the tiles hides it.
        event.preventDefault();
        playSound("back");
        send({ op: "close" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activate, closeScreen, moveTile, openScreen, showPage, sortLibrary]);

  // The grid slides along when the tile with the cursor would pass the
  // right edge.
  const focused = slots[index];
  const gridShift = focused ? Math.max(0, focused.x + focused.w - GRID_SHOWN) : 0;

  // The legend tracks what the buttons do where the cursor stands.
  const dayNight = {
    button: "y" as const,
    label: t(theme === "dark" ? "legend.day" : "legend.night"),
    onClick: toggleTheme
  };
  const options =
    paneOptions && !submenu
      ? [
          {
            button: "x" as const,
            label: paneOptions,
            onClick: () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }))
          }
        ]
      : [];
  const front = tiles[index];
  // In the library's list, Y changes its order.
  const yEntry =
    screen?.blade === GAME_LIBRARY && !submenu
      ? { button: "y" as const, label: sortLegend(librarySort), onClick: sortLibrary }
      : dayNight;
  const legend: DeckLegendEntry[] = menuBlade
    ? [
        { button: "a", label: t("legend.select") },
        { button: "b", label: t("legend.back"), onClick: screen ? closeScreen : () => showPage(0) },
        ...options,
        yEntry
      ]
    : [
        { button: "a", label: t("legend.select"), onClick: () => activate(index) },
        ...(front?.paneOptions
          ? [{ button: "x" as const, label: front.paneOptions, onClick: () => openScreen(front, "x") }]
          : []),
        dayNight
      ];

  return (
    <>
      <GlyphDefs />
      <Toast />

      <div className="xp-frame subway-frame" data-page={at === 0 && !screen ? "tiles" : "menu"}>
        <nav className="subway-pivot" data-shifted={pivotShift > 0 ? "true" : undefined} aria-label={t("legend.changePage")}>
          <div ref={trackRef} className="subway-pivot-track" style={{ transform: `translateX(${-pivotShift}px)` }}>
            {pages.map((blade, to) => (
              <button
                key={blade.id}
                type="button"
                className="subway-pivot-name"
                aria-current={to === at ? "page" : undefined}
                tabIndex={-1}
                onClick={() => showPage(to)}
              >
                {blade.label}
              </button>
            ))}
          </div>
        </nav>

        <Player state={state} />

        {menuBlade ? (
          <section
            // A new order starts the library's list again, at the game the
            // cursor was on (sortLibrary).
            key={`${menuBlade.id}:${visit}:${menuBlade.id === GAME_LIBRARY ? librarySort : ""}`}
            ref={menuRef}
            className="subway-page"
            data-tone="green"
            data-direction={direction > 0 ? "right" : "left"}
            aria-label={menuBlade.title}
          >
            <div className="subway-panel">
              <div className="blade-scroll subway-panel-scroll @container flex min-h-0 flex-col overflow-y-auto">
                <BladeMenu
                  bladeId={menuBlade.id}
                  items={menuBlade.menu}
                  feature={menuBlade.feature}
                  active
                  onSubmenuChange={setSubmenu}
                  onPaneOptionsChange={setPaneOptions}
                />
              </div>
            </div>
          </section>
        ) : (
          <section
            className="subway-home"
            data-direction={direction > 0 ? "right" : "left"}
            aria-label={home?.title}
          >
            <div className="subway-tiles" style={{ transform: `translateX(${u(-gridShift)})` }}>
              {tiles.map((item, to) =>
                slots[to] ? (
                  <Tile
                    key={item.id}
                    item={item}
                    slot={slots[to]}
                    focused={to === index}
                    wall={item.id === BIG && mosaic ? state.allGames : undefined}
                    register={(el) => {
                      tileEls.current[to] = el;
                    }}
                    onPick={() => activate(to)}
                    onPoint={() => {
                      if (to !== live.current.index) playSound("focus");
                      setFocus(to);
                    }}
                  />
                ) : null
              )}
            </div>
          </section>
        )}

        <footer className="xp-foot subway-foot">
          <DeckLegend
            entries={legend}
            hint={at > 0 && !screen ? { keys: ["←", "→"], label: t("legend.changePage") } : undefined}
          />
          {(menuBlade ?? blades[0])?.tray ? (
            <span className="xp-tray">
              <TrayPill tray={(menuBlade ?? blades[0]).tray!} />
            </span>
          ) : null}
          <HideMenu />
        </footer>
      </div>

      {/* The sub-blades, drawn as flat panels by subway.css. */}
      <AllGames tone="amber" />
      <FolderEditor />
      <Acknowledgements />
      <PicturePicker tone="indigo" />
      <Achievements tone="indigo" />
      <ManageContent tone="teal" />
      <GamePatches tone="green" />
    </>
  );
}
