import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { BladeDef } from "./blade";
import { BladeMenu, TrayPill, type MenuItem } from "./blade-menu";
import { GamerPicture } from "./gamercard";
import { Glyph, GlyphDefs } from "./glyph";
import { isDashboardKey } from "./keys";
import type { FaceButton } from "./legend";
import { getPreferences } from "./preferences";
import { loadSounds, playSound, switchSound } from "./sound";
import { toggleTheme, useTheme } from "./theme";
import { Toast } from "./toast";
import { AllGames } from "./all-games";
import { FolderEditor } from "./folder-editor";
import { Acknowledgements } from "./acknowledgements";
import { PicturePicker } from "./picture-picker";
import { Achievements } from "./achievements";
import { ManageContent } from "./manage-content";
import { GamePatches } from "./game-patches";
import { getNative, send, SHOWN_EVENT, type NativeState } from "../native";
import { t } from "../i18n";

/* ==========================================================================
   The Experience theme: the same blades, laid out as the console's second
   dashboard laid out its own menus (2008).

     start screen   Channels down the top left, one per blade: the current
                    one large, the two before it smaller above it. ↑ ↓
                    change channel (it wraps). Under them, the channel's
                    rows as a row of tiles that recedes to the right; the
                    tile in front has the cursor, ← → move along. A on a
                    tile does what A does on its row (plays a game, follows
                    a link) or opens the settings screen at it; X opens a
                    game's options.
     settings       The blade's own menu (blade-menu.tsx) on a panel, as
                    the console's settings screens were: the list on the
                    left, the current setting on the right. B, or Escape
                    outside a sub-menu, goes back to the tiles.

   Everything else is the blades' own: the sub-blades (restyled in experience.css),
   the toast, the sounds, Y for day and night, the dashboard key and Guide
   to hide it, and deep links (#graphics opens that channel, #system/theme
   its settings screen at that row).
   ========================================================================== */

// --- The row of tiles ---------------------------------------------------------------

/* Measured off the console's start screen at 1280x720, in hundredths of
   the frame's width (--u, experience.css): the front tile's box, and the point the
   others recede to. Each tile further back sits a fixed step deeper, so its
   scale is 1 / (1 + DEPTH k), and they meet edge to edge: tile k's left edge
   is where tile k - 1's right edge would be at its depth. */
const TILE_X = 7.5;
const TILE_Y = 19.4;
const TILE_W = 32.7;
const VANISH_Y = 29.8;
const DEPTH = 0.351;
/** Tiles further back than this are hidden (and stop at this depth). */
const DEEPEST = 7;

function tileStyle(offset: number): CSSProperties {
  if (offset < 0) {
    // Passed tiles leave to the left, at full size.
    const x = offset * (TILE_W + 6);
    return {
      transform: `translate(calc(var(--u) * ${x.toFixed(3)}), 0)`,
      opacity: 0,
      zIndex: 60 + offset
    };
  }
  const k = Math.min(offset, DEEPEST + 1);
  const scale = 1 / (1 + DEPTH * k);
  const vanishX = TILE_X + TILE_W;
  const left = vanishX + (TILE_X + k * TILE_W - vanishX) * scale;
  const top = VANISH_Y + (TILE_Y - VANISH_Y) * scale;
  const x = (left - TILE_X).toFixed(3);
  const y = (top - TILE_Y).toFixed(3);
  return {
    transform: `translate(calc(var(--u) * ${x}), calc(var(--u) * ${y})) scale(${scale.toFixed(4)})`,
    opacity: offset > DEEPEST ? 0 : 1,
    zIndex: 60 - offset,
    ["--fog" as string]: Math.min(0.32, offset * 0.055).toFixed(3)
  };
}

/** A row's value, for its tile and its accessible name. */
function valueText(item: MenuItem): string {
  const value = item.value;
  if (typeof value === "string" || typeof value === "number") return String(value);
  return "";
}

function Tile({
  item,
  offset,
  onClick
}: {
  item: MenuItem;
  offset: number;
  onClick: () => void;
}) {
  const className = `xp-tile${item.image ? " xp-tile--art" : ""}`;
  const inner = (
    <>
      <span className="xp-tile-sheen" aria-hidden="true" />
      <span className="xp-tile-art" aria-hidden="true">
        {item.image ? <img src={item.image} alt="" /> : <Glyph name={item.glyph} />}
      </span>
      <span className="xp-tile-text">
        <span className="xp-tile-label">{item.label}</span>
        {item.value ? <span className="xp-tile-value">{item.value}</span> : null}
      </span>
      <span className="xp-tile-fog" aria-hidden="true" />
    </>
  );
  const shared = {
    className,
    style: tileStyle(offset),
    "data-offset": offset,
    // Out of sight on either side: not painted at all.
    "data-far": offset < -1 || offset > DEEPEST + 1 ? "true" : undefined,
    "aria-current": offset === 0 ? ("true" as const) : undefined,
    tabIndex: offset === 0 ? 0 : -1,
    "aria-label": [item.label, valueText(item)].filter(Boolean).join(", ")
  };
  return item.href ? (
    <a
      href={item.href}
      {...shared}
      onClick={(event) => {
        // A tile further back comes to the front first; the front one
        // follows its link.
        if (offset !== 0) {
          event.preventDefault();
          onClick();
        } else playSound("select");
      }}
    >
      {inner}
    </a>
  ) : (
    <button type="button" {...shared} onClick={onClick}>
      {inner}
    </button>
  );
}

// --- The legend ---------------------------------------------------------------------

type DeckLegendEntry = { button: FaceButton; label: string; onClick?: () => void };

/** The legend as the 2008 dashboard set it: face buttons in a row along the bottom,
    and on the tiles the keys that change channel. */
function DeckLegend({ entries, channels }: { entries: DeckLegendEntry[]; channels: boolean }) {
  return (
    <div className="xp-legend">
      {entries.map((entry) => {
        const content = (
          <>
            <span className={`pad-key pad-key--${entry.button}`} aria-hidden="true">
              {entry.button.toUpperCase()}
            </span>
            {entry.label}
          </>
        );
        return entry.onClick ? (
          <button
            key={entry.button}
            type="button"
            className="legend-entry xp-legend-entry legend-toggle"
            onClick={entry.onClick}
            aria-keyshortcuts={entry.button.toUpperCase()}
          >
            {content}
          </button>
        ) : (
          <span key={entry.button} className="legend-entry xp-legend-entry">
            {content}
          </span>
        );
      })}
      {channels ? (
        <span className="legend-hint xp-legend-hint">
          <kbd className="legend-key">↑</kbd>
          <kbd className="legend-key">↓</kbd>
          {t("legend.changeChannel")}
        </span>
      ) : null}
    </div>
  );
}

function HideMenu() {
  return (
    <button type="button" className="xp-hide legend-toggle" onClick={() => send({ op: "close" })}>
      {t("legend.hideMenu")}
      <span className="pad-chip pad-chip--guide legend-guide" aria-label={t("legend.guide")} />
    </button>
  );
}

/** The signed-in player, at the top right, as the 2008 dashboard showed them. */
function Player({ state }: { state: NativeState }) {
  const player = state.profiles.find((profile) => profile.slot === 0) ??
    state.profiles.find((profile) => profile.slot >= 0);
  if (!player) return null;
  return (
    <div className="xp-player">
      <span className="xp-player-text">
        <span className="xp-player-tag">{player.gamertag}</span>
        {player.stats ? (
          <span className="xp-player-score">
            {player.stats.gamerscore}
            <span className="gamerscore-g" aria-hidden="true">
              G
            </span>
          </span>
        ) : null}
      </span>
      {player.picture ? (
        <img className="xp-player-picture" src={player.picture} alt="" width={64} height={64} />
      ) : (
        <span className="xp-player-picture">
          <GamerPicture />
        </span>
      )}
    </div>
  );
}

// --- The deck -----------------------------------------------------------------------

type Screen = { row: string; options: boolean };

/** The blade and row a hash names: "#system/theme" → ["system", "theme"]. */
function fromHash(): [string, string] {
  const [blade = "", row = ""] = window.location.hash.replace("#", "").split("/");
  return [blade, row];
}

export function ChannelDeck({ blades, state }: { blades: BladeDef[]; state: NativeState }) {
  const theme = useTheme();
  const [channel, setChannel] = useState(0);
  // The tile with the cursor on each channel, kept while the page runs.
  const [tiles, setTiles] = useState<Record<string, number>>({});
  const [screen, setScreen] = useState<Screen | null>(null);
  // Which way the last channel change went, for the tiles' entrance.
  const [direction, setDirection] = useState<1 | -1>(1);
  const [paneOptions, setPaneOptions] = useState<string | undefined>(undefined);
  const [submenu, setSubmenu] = useState(false);
  const hubRef = useRef<HTMLDivElement>(null);
  const lastPlaces = useRef<Record<string, number>>({});
  const screenRef = useRef<HTMLDivElement>(null);

  const count = blades.length;
  const blade = blades[Math.min(channel, count - 1)];
  const items = blade.menu;
  const tile = Math.min(tiles[blade.id] ?? 0, Math.max(0, items.length - 1));

  // Read inside the handlers without re-binding them on every move.
  const live = useRef({ blades, channel, tile, screen, blade, items });
  live.current = { blades, channel, tile, screen, blade, items };

  const setTile = useCallback((id: string, index: number) => {
    setTiles((current) => (current[id] === index ? current : { ...current, [id]: index }));
  }, []);

  const goToChannel = useCallback(
    (index: number, step: 1 | -1) => {
      const next = ((index % count) + count) % count;
      playSound(switchSound(next));
      setDirection(step);
      setChannel(next);
      setScreen(null);
      if (window.location.hash.replace("#", "") !== blades[next].id) {
        history.replaceState(null, "", `#${blades[next].id}`);
      }
    },
    [blades, count]
  );

  const openScreen = useCallback(
    (row: string, options = false) => {
      const id = live.current.blade.id;
      // blade-menu.tsx puts its cursor on the row a hash names.
      history.replaceState(null, "", `#${id}/${row}`);
      playSound("open");
      setScreen({ row, options });
    },
    []
  );

  const closeScreen = useCallback(() => {
    // Back on the tiles, the cursor stands on the row it left in the list.
    const rows = Array.from(screenRef.current?.querySelectorAll<HTMLElement>(".menu-row") ?? []);
    const at = rows.findIndex((row) => row.dataset.focused === "true");
    if (at >= 0) setTile(live.current.blade.id, at);
    playSound("back");
    setScreen(null);
  }, [setTile]);

  // The settings screen took its row from the hash: drop the row again, so
  // a later state update can't put the cursor back on it, and move keyboard
  // focus into the list (blade-menu.tsx's own effects ran first, as a
  // child's do). X on a tile goes on to open the row's options.
  useEffect(() => {
    if (!screen) return;
    history.replaceState(null, "", `#${live.current.blade.id}`);
    const frame = window.requestAnimationFrame(() => {
      const row = screenRef.current?.querySelector<HTMLElement>('.menu-row[data-focused="true"]');
      row?.focus({ preventScroll: false });
      if (screen.options && row) {
        row.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true }));
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [screen]);

  // Back on the tiles: keyboard focus goes to the one in front. A screen
  // that went away with a sub-menu open (a deep link elsewhere) can't leave
  // the page thinking one still is.
  useLayoutEffect(() => {
    if (screen) return;
    document.documentElement.dataset.submenu = "off";
    setSubmenu(false);
    const front = hubRef.current?.querySelector<HTMLElement>('.xp-tile[aria-current="true"]');
    if (front && document.activeElement !== front && !document.querySelector(".subblade-layer")) {
      front.focus({ preventScroll: true });
    }
  }, [screen, channel, tile]);

  // The tile in front hears that it has the cursor, as a row in the list
  // does (a game asks for its details).
  useEffect(() => {
    if (!screen) items[tile]?.onFocus?.();
  }, [screen, tile, items]);

  // Preferences apply from the first render on, and the sounds load up front
  // only for people who have turned them on.
  useEffect(() => {
    if (getPreferences().sound === "on") void loadSounds();
  }, []);

  // Choosing a row, a pane button, the tray or a link inside a pane clicks.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".menu-row, .pane-button, .tray, .pane-link")) playSound("select");
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Experience has one colour: green, whichever channel is showing.
  useEffect(() => {
    document.documentElement.dataset.tone = "green";
  }, []);

  // Deep links: "#graphics" opens that channel, "#system/theme" its settings
  // screen at that row. Each time the app shows the dashboard it starts over
  // on the channel it asks for, at its first tile.
  // The blades are rebuilt on every state update; only their ids matter here.
  const ids = blades.map((b) => b.id).join(" ");
  useEffect(() => {
    const apply = (shown: boolean) => {
      const [id, row] = fromHash();
      const all = live.current.blades;
      const index = all.findIndex((b) => b.id === id);
      if (index < 0) return;
      setChannel(index);
      const rowIndex = row ? all[index].menu.findIndex((item) => item.id === row) : -1;
      if (rowIndex >= 0) {
        setTile(all[index].id, rowIndex);
        setScreen({ row, options: false });
      } else {
        setScreen(null);
        if (shown) setTile(all[index].id, 0);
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
  }, [ids, setTile]);

  const activate = useCallback(
    (index: number) => {
      const { items: rows, blade: current } = live.current;
      const item = rows[index];
      if (!item) return;
      if (item.href) {
        hubRef.current?.querySelector<HTMLElement>('.xp-tile[data-offset="0"]')?.click();
      } else if (item.onSelect) {
        playSound("select");
        item.onSelect();
      } else {
        setTile(current.id, index);
        openScreen(item.id);
      }
    },
    [openScreen, setTile]
  );

  const moveTile = useCallback(
    (step: number) => {
      const { tile: at, items: rows, blade: current } = live.current;
      const next = Math.max(0, Math.min(rows.length - 1, at + step));
      if (next === at) {
        playSound("bump");
        return;
      }
      playSound("focus");
      setTile(current.id, next);
    },
    [setTile]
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

      if ((key === "y" || key === "Y") && !event.repeat) {
        toggleTheme();
        return;
      }

      const { screen: open, tile: at, items: rows, channel: current } = live.current;
      if (open) {
        // blade-menu.tsx has the list; a sub-menu keeps B and Escape.
        const inSubmenu = document.documentElement.dataset.submenu === "on";
        if ((isB || key === "Escape") && !inSubmenu && !event.repeat) {
          event.preventDefault();
          closeScreen();
        }
        return;
      }

      if (key === "ArrowLeft" || key === "ArrowRight") {
        event.preventDefault();
        moveTile(key === "ArrowRight" ? 1 : -1);
      } else if (key === "ArrowUp" || key === "ArrowDown") {
        event.preventDefault();
        const step = key === "ArrowDown" ? 1 : -1;
        goToChannel(current + step, step);
      } else if (isA) {
        event.preventDefault();
        if (!event.repeat) activate(at);
      } else if ((key === "x" || key === "X") && !event.repeat) {
        const item = rows[at];
        if (!item?.paneOptions) return;
        event.preventDefault();
        openScreen(item.id, true);
      } else if (isB && !event.repeat) {
        // B goes back to the first channel; there, nowhere further back.
        event.preventDefault();
        if (current === 0) playSound("bump");
        else goToChannel(0, -1);
      } else if (key === "Escape" && !event.repeat) {
        // The keyboard has no Guide button: Escape on the tiles hides it.
        event.preventDefault();
        playSound("back");
        send({ op: "close" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activate, closeScreen, goToChannel, moveTile, openScreen]);

  // The legend tracks what the buttons do where the cursor stands.
  const front = items[tile];
  const dayNight = {
    button: "y" as const,
    label: t(theme === "dark" ? "legend.day" : "legend.night"),
    onClick: toggleTheme
  };
  const legend: DeckLegendEntry[] = screen
    ? [
        { button: "a", label: t("legend.select") },
        { button: "b", label: t("legend.back"), onClick: closeScreen },
        ...(paneOptions && !submenu
          ? [
              {
                button: "x" as const,
                label: paneOptions,
                onClick: () =>
                  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }))
              }
            ]
          : []),
        dayNight
      ]
    : [
        { button: "a", label: t("legend.select"), onClick: () => activate(tile) },
        ...(front?.paneOptions
          ? [{ button: "x" as const, label: front.paneOptions, onClick: () => openScreen(front.id, true) }]
          : []),
        dayNight
      ];

  // The channel names: the current one, and the ones before it above it
  // (wrapping). A name that wraps round from one end to the other fades
  // rather than travelling across the list (data-jump).
  const names = blades.map((b, index) => {
    let place = index - channel;
    if (place > count / 2) place -= count;
    if (place <= -count / 2) place += count;
    const before = lastPlaces.current[b.id];
    return { b, index, place, jump: before !== undefined && Math.abs(before - place) > 1 };
  });
  useEffect(() => {
    lastPlaces.current = Object.fromEntries(names.map(({ b, place }) => [b.id, place]));
  });

  return (
    <>
      <GlyphDefs />
      <Toast />

      <div className="xp-frame" data-screen={screen ? "settings" : "tiles"}>
        <div ref={hubRef} className="xp-hub" inert={screen ? true : undefined} aria-hidden={screen ? true : undefined}>
          <nav className="xp-channels" aria-label={t("legend.changeChannel")}>
            {names.map(({ b, index, place, jump }) => (
              <button
                key={b.id}
                type="button"
                className="xp-channel"
                data-place={String(Math.max(-4, Math.min(2, place)))}
                data-jump={jump ? "true" : undefined}
                data-home={index === 0 ? "true" : undefined}
                aria-current={place === 0 ? "true" : undefined}
                tabIndex={-1}
                onClick={() => (place === 0 ? undefined : goToChannel(index, place > 0 ? 1 : -1))}
              >
                {b.title}
              </button>
            ))}
          </nav>

          <Player state={state} />

          <div className="xp-tiles" key={blade.id} data-direction={direction > 0 ? "down" : "up"}>
            {items.map((item, index) => (
              <Tile
                key={item.id}
                item={item}
                offset={index - tile}
                onClick={() => {
                  if (index === tile) activate(index);
                  else {
                    playSound("focus");
                    setTile(blade.id, index);
                  }
                }}
              />
            ))}
            {items.length > 0 ? (
              <span className="xp-tile-count" aria-hidden="true">
                {t("channel.tileCount", { index: tile + 1, count: items.length })}
              </span>
            ) : null}
          </div>
        </div>

        {screen ? (
          <section ref={screenRef} className="xp-screen" data-tone="green" aria-label={blade.title}>
            <h2 className="xp-screen-title">{blade.title}</h2>
            <div className="xp-panel">
              <div className="blade-scroll xp-panel-scroll @container flex min-h-0 flex-col overflow-y-auto">
                <BladeMenu
                  bladeId={blade.id}
                  items={items}
                  feature={blade.feature}
                  active
                  onSubmenuChange={setSubmenu}
                  onPaneOptionsChange={setPaneOptions}
                />
              </div>
            </div>
          </section>
        ) : null}

        <footer className="xp-foot">
          <DeckLegend entries={legend} channels={!screen} />
          {blade.tray ? (
            <span className="xp-tray">
              <TrayPill tray={blade.tray} />
            </span>
          ) : null}
          <HideMenu />
        </footer>
      </div>

      {/* The sub-blades, drawn as Experience panels by experience.css. */}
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
