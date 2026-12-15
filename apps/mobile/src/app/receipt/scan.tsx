import { useMutation } from "@tanstack/react-query";
import { Image } from "expo-image";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
	ActivityIndicator,
	Platform,
	Pressable,
	ScrollView,
	StyleSheet,
	View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "@/auth/auth-context";
import { AuthButton } from "@/components/auth-button";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
	decodeBase64,
	describeScanFailure,
	describeScanRequestError,
	MAX_SCAN_UPLOAD_BYTES,
	SCAN_IMAGE_COMPRESSION,
	SCAN_IMAGE_MAX_EDGE,
	uploadReceiptScan,
} from "@/receipts/scan";
import { useTRPC } from "@/trpc/provider";

type ScanPhase = "idle" | "preparing" | "uploading" | "reading";

const PHASE_LABELS: Record<Exclude<ScanPhase, "idle">, string> = {
	preparing: "Preparing photo…",
	uploading: "Uploading photo…",
	reading: "Reading receipt…",
};

function paramValue(value: string | string[] | undefined): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

export default function ReceiptScanScreen() {
	const params = useLocalSearchParams<{ tripId?: string | string[] }>();
	const tripId = paramValue(params.tripId);
	const { status, authorizedFetch } = useAuth();
	const trpc = useTRPC();
	const router = useRouter();
	const theme = useTheme();
	const sessionReady = status === "guest" || status === "account";
	const [phase, setPhase] = useState<ScanPhase>("idle");
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [failedScanId, setFailedScanId] = useState<string | null>(null);
	const [previewUri, setPreviewUri] = useState<string | null>(null);
	const processScan = useMutation(trpc.scan.process.mutationOptions());
	const busy = phase !== "idle";
	const mountedRef = useRef(true);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	async function runOcr(scanId: string): Promise<void> {
		if (tripId === null) {
			return;
		}
		setPhase("reading");
		setErrorMessage(null);
		setFailedScanId(scanId);
		try {
			const result = await processScan.mutateAsync({ scanId });
			if (!mountedRef.current) {
				return;
			}
			if (result.status === "failed") {
				setPhase("idle");
				setErrorMessage(describeScanFailure(result.errorCode));
				return;
			}
			setPhase("idle");
			setFailedScanId(null);
			router.replace({
				pathname: "/receipt/new",
				params: { tripId, scanId },
			});
		} catch (error) {
			if (!mountedRef.current) {
				return;
			}
			setPhase("idle");
			setErrorMessage(describeScanRequestError(error));
		}
	}

	async function prepareAndUpload(imageUri: string): Promise<void> {
		if (tripId === null) {
			return;
		}
		setPhase("preparing");
		setErrorMessage(null);
		setFailedScanId(null);

		let imageBytes: Uint8Array;
		try {
			const context = ImageManipulator.manipulate(imageUri, {
				maxWidth: SCAN_IMAGE_MAX_EDGE,
				maxHeight: SCAN_IMAGE_MAX_EDGE,
			});
			const rendered = await context.renderAsync();
			const saved = await rendered.saveAsync({
				format: SaveFormat.JPEG,
				compress: SCAN_IMAGE_COMPRESSION,
				base64: true,
			});
			if (saved.base64 === undefined || saved.base64.length === 0) {
				throw new Error("Image manipulator returned no image data");
			}
			setPreviewUri(saved.uri);
			imageBytes = decodeBase64(saved.base64);
		} catch {
			if (!mountedRef.current) {
				return;
			}
			setPhase("idle");
			setErrorMessage("Could not prepare that photo. Try another image.");
			return;
		}

		if (!mountedRef.current) {
			return;
		}
		if (imageBytes.byteLength > MAX_SCAN_UPLOAD_BYTES) {
			setPhase("idle");
			setErrorMessage(
				"That photo is too large to upload. Try a smaller photo.",
			);
			return;
		}

		setPhase("uploading");
		let scanId: string;
		try {
			const uploaded = await uploadReceiptScan({
				authorizedFetch,
				tripId,
				image: imageBytes,
			});
			scanId = uploaded.scanId;
		} catch (error) {
			if (!mountedRef.current) {
				return;
			}
			setPhase("idle");
			setErrorMessage(describeScanRequestError(error));
			return;
		}
		if (!mountedRef.current) {
			return;
		}
		await runOcr(scanId);
	}

	async function pickImage(source: "camera" | "library"): Promise<void> {
		if (busy || tripId === null || !sessionReady) {
			return;
		}

		let imageUri: string | null = null;
		try {
			if (Platform.OS !== "web") {
				const permission =
					source === "camera"
						? await ImagePicker.requestCameraPermissionsAsync()
						: await ImagePicker.requestMediaLibraryPermissionsAsync();
				if (!permission.granted) {
					if (mountedRef.current) {
						setErrorMessage(
							source === "camera"
								? "Camera access is needed to photograph a receipt. Enable it in system settings and try again."
								: "Photo access is needed to choose a receipt. Enable it in system settings and try again.",
						);
					}
					return;
				}
			}

			const options: ImagePicker.ImagePickerOptions = {
				mediaTypes: ["images"],
				allowsEditing: false,
				exif: false,
				quality: 1,
			};
			const result =
				source === "camera"
					? await ImagePicker.launchCameraAsync(options)
					: await ImagePicker.launchImageLibraryAsync(options);
			if (!mountedRef.current || result.canceled) {
				return;
			}
			const asset = result.assets[0];
			if (asset === undefined) {
				setErrorMessage("No image was selected. Try again.");
				return;
			}
			setPreviewUri(asset.uri);
			imageUri = asset.uri;
		} catch {
			if (mountedRef.current) {
				setErrorMessage("Could not open the photo picker. Try again.");
			}
			return;
		}

		if (imageUri !== null) {
			await prepareAndUpload(imageUri);
		}
	}

	function retryOcr(): void {
		if (failedScanId === null || busy) {
			return;
		}
		void runOcr(failedScanId);
	}

	function enterManually(): void {
		if (tripId === null) {
			return;
		}
		if (failedScanId === null) {
			router.replace({ pathname: "/receipt/new", params: { tripId } });
			return;
		}
		router.replace({
			pathname: "/receipt/new",
			params: { tripId, scanId: failedScanId },
		});
	}

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<ScrollView
					style={styles.scrollView}
					contentContainerStyle={styles.scrollContent}
				>
					<View style={styles.header}>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel="Close"
							onPress={() => router.back()}
							style={({ pressed }) => pressed && styles.pressed}
						>
							<ThemedText type="link" themeColor="textSecondary">
								Close
							</ThemedText>
						</Pressable>
						<ThemedText type="subtitle">Scan receipt</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							Take a clear photo of the whole receipt, or choose one from your
							library. FairShare only supports EUR receipts. You will review
							everything before saving.
						</ThemedText>
					</View>

					{status === "loading" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">Restoring your session…</ThemedText>
						</ThemedView>
					) : null}

					{status === "signed_out" || status === "error" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">
								Sign in to scan a receipt
							</ThemedText>
							<AuthButton
								label="Go to Home"
								onPress={() => router.replace("/")}
								variant="secondary"
							/>
						</ThemedView>
					) : null}

					{sessionReady && tripId === null ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="small" style={styles.errorText}>
								This scan link is invalid.
							</ThemedText>
						</ThemedView>
					) : null}

					{previewUri !== null ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<Image
								accessibilityLabel="Selected receipt photo"
								contentFit="contain"
								source={{ uri: previewUri }}
								style={styles.preview}
							/>
						</ThemedView>
					) : null}

					{phase !== "idle" ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<View style={styles.progressRow}>
								<ActivityIndicator color={theme.accent} />
								<ThemedText type="smallBold">{PHASE_LABELS[phase]}</ThemedText>
							</View>
							<ThemedText type="small" themeColor="textSecondary">
								{phase === "reading"
									? "The photo is sent to Google Cloud Vision for text recognition. This takes a few seconds."
									: "Your photo stays private and is uploaded to this trip."}
							</ThemedText>
						</ThemedView>
					) : null}

					{errorMessage !== null ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="small" style={styles.errorText}>
								{errorMessage}
							</ThemedText>
							{failedScanId !== null ? (
								<>
									<AuthButton label="Try OCR again" onPress={retryOcr} />
									<AuthButton
										label="Enter receipt manually"
										onPress={enterManually}
										variant="secondary"
									/>
								</>
							) : null}
						</ThemedView>
					) : null}

					{sessionReady && tripId !== null && !busy ? (
						<ThemedView type="backgroundElement" style={styles.card}>
							<ThemedText type="smallBold">
								{previewUri === null
									? "Add a receipt photo"
									: "Use another photo"}
							</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								The image is uploaded privately to your trip. OCR processing
								uses Google Cloud Vision.
							</ThemedText>
							{Platform.OS !== "web" ? (
								<AuthButton
									label="Take photo"
									onPress={() => {
										void pickImage("camera");
									}}
								/>
							) : null}
							<AuthButton
								label="Choose photo"
								onPress={() => {
									void pickImage("library");
								}}
								variant={Platform.OS === "web" ? "primary" : "secondary"}
							/>
						</ThemedView>
					) : null}
				</ScrollView>
			</SafeAreaView>
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	safeArea: { flex: 1, width: "100%" },
	scrollView: { flex: 1, width: "100%" },
	scrollContent: {
		width: "100%",
		maxWidth: MaxContentWidth,
		alignSelf: "center",
		paddingHorizontal: Spacing.four,
		paddingTop: Spacing.five,
		paddingBottom: Spacing.six,
		gap: Spacing.three,
	},
	header: { gap: Spacing.two, marginBottom: Spacing.two },
	card: {
		gap: Spacing.three,
		padding: Spacing.four,
		borderRadius: Spacing.four,
	},
	preview: {
		width: "100%",
		height: 240,
		borderRadius: Spacing.three,
	},
	progressRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
