import { NativeTabs } from "expo-router/native-tabs";
import { useColorScheme } from "react-native";

import { useAuth } from "@/auth/auth-context";
import { Colors } from "@/constants/theme";

export default function AppTabs() {
	const scheme = useColorScheme();
	const colors = Colors[scheme === "dark" ? "dark" : "light"];
	const { status } = useAuth();
	const hasSession = status === "guest" || status === "account";

	return (
		<NativeTabs
			hidden={!hasSession}
			backgroundColor={colors.background}
			indicatorColor={colors.backgroundElement}
			labelStyle={{ selected: { color: colors.text } }}
		>
			<NativeTabs.Trigger name="quick-split">
				<NativeTabs.Trigger.Label>Quick receipt</NativeTabs.Trigger.Label>
				<NativeTabs.Trigger.Icon
					src={require("@/assets/images/tabIcons/receipt.png")}
					renderingMode="template"
				/>
			</NativeTabs.Trigger>

			<NativeTabs.Trigger name="trips">
				<NativeTabs.Trigger.Label>Trips</NativeTabs.Trigger.Label>
				<NativeTabs.Trigger.Icon
					src={require("@/assets/images/tabIcons/explore.png")}
					renderingMode="template"
				/>
			</NativeTabs.Trigger>

			<NativeTabs.Trigger name="index">
				<NativeTabs.Trigger.Label>Account</NativeTabs.Trigger.Label>
				<NativeTabs.Trigger.Icon
					src={require("@/assets/images/tabIcons/account.png")}
					renderingMode="template"
				/>
			</NativeTabs.Trigger>
		</NativeTabs>
	);
}
