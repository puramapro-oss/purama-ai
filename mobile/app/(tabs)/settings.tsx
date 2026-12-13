import { useState } from "react";
import { View, Text, ScrollView, TouchableOpacity, Alert, Linking, Platform, Share } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/hooks/useAuth";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

interface SettingsItemProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  color?: string;
  badge?: string;
  testID?: string;
  error?: string;
}

function SettingsItem({ icon, label, onPress, color = "#fff", badge, testID, error }: SettingsItemProps) {
  return (
    <>
    <TouchableOpacity
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="flex-row items-center py-3.5 px-1"
      activeOpacity={0.6}
    >
      <Ionicons name={icon} size={22} color={color} />
      <Text className="text-white flex-1 ml-4 text-base">{label}</Text>
      {badge && <Badge text={badge} variant="accent" />}
      <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.2)" style={{ marginLeft: 8 }} />
    </TouchableOpacity>
    {error && <Text accessibilityRole="alert" className="text-white/80 px-1 pb-3">{error}</Text>}
    </>
  );
}

export default function SettingsScreen() {
  const { profile, signOut } = useAuth();
  const [permissionHelp, setPermissionHelp] = useState("");
  const [unavailableLinks, setUnavailableLinks] = useState<Record<string, boolean>>({});

  const openDevicePermissions = async () => {
    if (Platform.OS === "web") {
      setPermissionHelp("Ouvrez les informations ou les réglages de ce site dans votre navigateur pour consulter et modifier ses autorisations.");
      return;
    }
    if (Platform.OS !== "ios" && Platform.OS !== "android") {
      setPermissionHelp("Ouvrez les réglages de confidentialité de votre système pour consulter les autorisations accordées à cette application.");
      return;
    }
    setPermissionHelp("");
    try {
      await Linking.openSettings();
    } catch {
      setPermissionHelp(Platform.OS === "ios"
        ? "Ouvrez manuellement Réglages, puis recherchez cette application pour consulter ses autorisations."
        : "Ouvrez manuellement Paramètres, puis Applications. Sélectionnez cette application et ouvrez Autorisations.");
    }
  };

  // Reuse the existing web pages. Protected destinations authenticate in the
  // browser; never attach a native session or access token to a URL.
  const openWebPage = async (path: string) => {
    setUnavailableLinks(previous => ({ ...previous, [path]: false }));
    try {
      await Linking.openURL("https://purama-ai.purama.dev" + path);
    } catch {
      setUnavailableLinks(previous => ({ ...previous, [path]: true }));
    }
  };

  const webAction = (path: string) => ({
    onPress: () => { void openWebPage(path); },
    error: unavailableLinks[path]
      ? "Impossible d’ouvrir cette page. Réessayez en touchant son lien."
      : undefined,
  });

  const handleShare = async () => {
    try {
      await Share.share({
        message: `Rejoins Purama AI ! Utilise mon code ${profile?.referral_code ?? ""} pour obtenir des bonus. https://purama-ai.purama.dev`,
      });
    } catch {
      // cancelled
    }
  };

  const handleSignOut = () => {
    Alert.alert("Deconnexion", "Es-tu sur de vouloir te deconnecter ?", [
      { text: "Annuler", style: "cancel" },
      {
        text: "Deconnecter",
        style: "destructive",
        onPress: async () => {
          await signOut();
          router.replace("/(auth)/login");
        },
      },
    ]);
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top"]}>
      <ScrollView className="flex-1 px-4" showsVerticalScrollIndicator={false}>
        <Text className="text-white text-2xl font-bold mt-2 mb-6">Plus</Text>

        <Button
          testID="settings-communication"
          title="Communiquer par écrit"
          variant="secondary"
          onPress={() => router.push("/communication")}
          style={{ minHeight: 56, marginBottom: 24 }}
          textStyle={{ fontSize: 20, textAlign: "center" }}
        />

        {/* Profile card */}
        <GlassCard className="mb-6">
          <View className="flex-row items-center gap-4">
            <View className="w-14 h-14 rounded-full bg-accent/20 items-center justify-center">
              <Text className="text-accent text-xl font-bold">
                {profile?.full_name?.charAt(0)?.toUpperCase() ?? "?"}
              </Text>
            </View>
            <View className="flex-1">
              <Text className="text-white font-bold text-lg">{profile?.full_name ?? "Utilisateur"}</Text>
              <Text className="text-white/40 text-sm">{profile?.email ?? ""}</Text>
            </View>
            <Badge text={profile?.plan?.toUpperCase() ?? "FREE"} variant="accent" />
          </View>
        </GlassCard>

        {/* Sections */}
        <Text className="text-white/50 text-xs mb-3">Certaines pages s’ouvrent dans le navigateur et peuvent nécessiter une connexion.</Text>
        <GlassCard className="mb-4">
          <SettingsItem testID="settings-accessible-one" icon="accessibility" label="Accessible pour moi" onPress={() => router.push('/accessible-one')} />
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-accessibility-watch" icon="watch" label="Régler ma montre" onPress={() => router.push('/accessibility-watch')} />
        </GlassCard>

        <GlassCard className="mb-4">
          <SettingsItem testID="settings-parrainage" icon="people" label="Parrainage" {...webAction("/parrainage")} badge={profile?.referral_code ?? undefined} />
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-concours" icon="trophy" label="Concours" {...webAction("/concours")} />
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-tirage" icon="ticket" label="Tirage mensuel" {...webAction("/dashboard/tirage")} />
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-boutique" icon="bag" label="Boutique" {...webAction("/dashboard/boutique")} />
        </GlassCard>

        <GlassCard className="mb-4">
          <SettingsItem testID="settings-share" icon="share-social" label="Partager l'app" onPress={handleShare} />
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-ecosystem" icon="apps" label="Ecosysteme Purama" {...webAction("/ecosystem")} />
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-aide" icon="help-circle" label="Aide et FAQ" {...webAction("/dashboard/aide")} />
        </GlassCard>

        <GlassCard className="mb-4">
          <SettingsItem testID="settings-notifications" icon="notifications" label="Notifications" {...webAction("/notification-settings")} />
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-device-permissions" icon="shield-checkmark" label="Autorisations de l’application" onPress={openDevicePermissions} />
          {permissionHelp !== "" && (
            <Text accessibilityRole="alert" className="text-white/80 px-1 pb-3">{permissionHelp}</Text>
          )}
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-privacy" icon="shield" label="Politique de confidentialité" {...webAction("/politique-de-confidentialite")} />
          <View className="h-px bg-white/[0.06]" />
          <SettingsItem testID="settings-legal" icon="document-text" label="Mentions légales" {...webAction("/mentions-legales")} />
        </GlassCard>

        <TouchableOpacity
          testID="settings-logout"
          onPress={handleSignOut}
          className="bg-red-500/10 border border-red-500/20 rounded-2xl py-4 items-center mb-8"
          activeOpacity={0.7}
        >
          <Text className="text-red-400 font-semibold text-base">Se deconnecter</Text>
        </TouchableOpacity>

        <Text className="text-white/20 text-xs text-center mb-8">
          Purama AI v1.0.0 - SASU PURAMA - Art. 293B du CGI
        </Text>

        <View className="h-4" />
      </ScrollView>
    </SafeAreaView>
  );
}
