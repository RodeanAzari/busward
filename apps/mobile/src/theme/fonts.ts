// The four font files the type scale uses (DESIGN.md "Type"), bundled with the app from the
// official @expo-google-fonts packages (SIL Open Font License). Per-weight imports keep the
// other weights out of the bundle. Keys must match `fontFamilies` in tokens.ts.
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Sora_700Bold } from '@expo-google-fonts/sora/700Bold';
import type { FontFamily } from './tokens';

export const fontAssets: Record<FontFamily, number> = {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Sora_700Bold,
};
