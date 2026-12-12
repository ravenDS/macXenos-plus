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
import { useSkin } from "./ui/theme";
import { SoundOffer } from "./ui/sound-offer";
import { UpdateOffer } from "./ui/update-offer";

function App() {
  const state = useNative();
  // The blades' text is read when they are built: build them again when the
  // language changes, and Home's rows when the game list does.
  const language = useLanguage();
  const { gameList } = usePreferences();
  // Experience lays the same blades out as channels of tiles (channel-deck.tsx).
  const experience = useSkin() === "experience";
  const blades = useMemo(() => buildBlades(state, gameList, experience), [state, language, gameList, experience]);
  if (!state.connected) return <DashboardBackdrop />;
  return (
    <>
      <DashboardBackdrop />
      {experience ? <ChannelDeck blades={blades} state={state} /> : <BladeDeck blades={blades} />}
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
