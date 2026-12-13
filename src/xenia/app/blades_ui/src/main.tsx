import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";
import "./globals.css";
import { buildBlades } from "./content/blades";
import { useNative } from "./native";
import { useLanguage } from "./i18n";
import { BladeDeck } from "./ui/blade-deck";
import { ChannelDeck } from "./ui/channel-deck";
import { DashboardBackdrop } from "./ui/dashboard-field";
import { startGamepad } from "./ui/gamepad";
import { usePreferences } from "./ui/preferences";
import { SubwayDeck } from "./ui/subway-deck";
import { useLibrarySort } from "./ui/all-games";
import { cardSkin, channelSkin, useSkin } from "./ui/theme";
import { SoundOffer } from "./ui/sound-offer";
import { UpdateOffer } from "./ui/update-offer";

function App() {
  const state = useNative();
  // The blades' text is read when they are built: build them again when the
  // language changes, and Home's rows when the game list does.
  const language = useLanguage();
  const { gameList } = usePreferences();
  // Experience and Kinetic lay the same blades out as channels of cards
  // (channel-deck.tsx), Subway as pages under a row of their names
  // (subway-deck.tsx).
  const skin = useSkin();
  const cards = cardSkin(skin) ? skin : undefined;
  // Their library's list follows the library's order (Y changes it).
  const librarySort = useLibrarySort();
  const order = cards ? librarySort : undefined;
  const blades = useMemo(
    () => buildBlades(state, gameList, cards, order),
    [state, language, gameList, cards, order]
  );
  if (!state.connected) return <DashboardBackdrop />;
  return (
    <>
      <DashboardBackdrop />
      {skin === "subway" ? (
        <SubwayDeck blades={blades} state={state} />
      ) : channelSkin(skin) ? (
        <ChannelDeck blades={blades} state={state} look={skin} />
      ) : (
        <BladeDeck blades={blades} />
      )}
      <SoundOffer />
      <UpdateOffer />
    </>
  );
}

startGamepad();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
