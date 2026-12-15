import {
	formatCents,
	type ReceiptDetail,
	type ReceiptReviewIssue,
} from "@fairshare/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
	KeyboardAvoidingView,
	Platform,
	Pressable,
	ScrollView,
	StyleSheet,
	TextInput,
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
	computedTotalCents,
	emptyReceiptDraft,
	lineTotalText,
	newDraftItem,
	parseReceiptDraft,
	type ReceiptDraft,
	type ReceiptDraftItem,
	receiptDraftFromDetail,
} from "@/receipts/draft";
import {
	describeReviewIssues,
	receiptDraftFromReviewDraft,
} from "@/receipts/review";
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

function paramValue(value: string | string[] | undefined): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

export default function ReceiptEditorScreen() {
	const params = useLocalSearchParams<{
		tripId?: string | string[];
		receiptId?: string | string[];
		scanId?: string | string[];
	}>();
	const tripId = paramValue(params.tripId);
	const receiptId = paramValue(params.receiptId);
	const scanId = paramValue(params.scanId);
	const editing = receiptId !== null;
	const scanMode = !editing && scanId !== null;
	const { status } = useAuth();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const router = useRouter();
	const theme = useTheme();
	const sessionReady = status === "guest" || status === "account";
	const paramsValid = editing || tripId !== null;

	const [draft, setDraft] = useState<ReceiptDraft>(emptyReceiptDraft);
	const [initialized, setInitialized] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	const [scanIssues, setScanIssues] = useState<readonly ReceiptReviewIssue[]>(
		[],
	);
	const [scanApplied, setScanApplied] = useState(false);
	const totalTouched = useRef(false);

	const detailQuery = useQuery({
		...trpc.receipt.get.queryOptions({ receiptId: receiptId ?? "" }),
		enabled: sessionReady && receiptId !== null,
	});
	const scanQuery = useQuery({
		...trpc.scan.parse.queryOptions({ scanId: scanId ?? "" }),
		enabled: sessionReady && scanMode,
	});

	useEffect(() => {
		if (!editing || initialized || detailQuery.data === undefined) {
			return;
		}
		setDraft(receiptDraftFromDetail(detailQuery.data));
		totalTouched.current = true;
		setInitialized(true);
	}, [detailQuery.data, editing, initialized]);

	useEffect(() => {
		if (!scanMode || scanApplied || scanQuery.data === undefined) {
			return;
		}
		setDraft(receiptDraftFromReviewDraft(scanQuery.data.draft));
		totalTouched.current = scanQuery.data.draft.totalCents !== null;
		setScanIssues(scanQuery.data.draft.issues);
		setScanApplied(true);
	}, [scanApplied, scanMode, scanQuery.data]);

	const scanLoading =
		sessionReady && scanMode && !scanApplied && !scanQuery.isError;
	const scanPrefillFailed = sessionReady && scanMode && scanQuery.isError;
	const scanFormReady = !scanMode || scanApplied || scanPrefillFailed;
	const scanIssueMessages = describeReviewIssues(scanIssues);

	function handleSaved(receipt: ReceiptDetail) {
		queryClient.setQueryData(
			trpc.receipt.get.queryKey({ receiptId: receipt.id }),
			receipt,
		);
		void queryClient.invalidateQueries({
			queryKey: trpc.receipt.list.queryKey({ tripId: receipt.tripId }),
		});
		router.replace({
			pathname: "/receipt/[receiptId]",
			params: { receiptId: receipt.id },
		});
	}

	const createReceipt = useMutation({
		...trpc.receipt.create.mutationOptions(),
		onSuccess: handleSaved,
	});
	const updateReceipt = useMutation({
		...trpc.receipt.update.mutationOptions(),
		onSuccess: handleSaved,
	});
	const busy = createReceipt.isPending || updateReceipt.isPending;
	const actionError =
		createReceipt.error !== null
			? describeDomainError(createReceipt.error)
			: updateReceipt.error !== null
				? describeDomainError(updateReceipt.error)
				: null;

	function changeDraft(mutator: (current: ReceiptDraft) => ReceiptDraft): void {
		setDraft((current) => {
			const next = mutator(current);
			if (totalTouched.current) {
				return next;
			}
			const computed = computedTotalCents(next);
			return computed === null || computed === 0
				? next
				: { ...next, total: formatCents(computed, { showCurrency: false }) };
		});
	}

	function updateItem(
		key: string,
		patch: Partial<Omit<ReceiptDraftItem, "key">>,
	): void {
		changeDraft((current) => ({
			...current,
			items: current.items.map((item) =>
				item.key === key ? { ...item, ...patch } : item,
			),
		}));
	}

	function fillLineTotal(item: ReceiptDraftItem): void {
		const total = lineTotalText(item.quantity, item.unitPrice);
		if (total === null) {
			return;
		}
		updateItem(item.key, { total });
	}

	function addItem(): void {
		changeDraft((current) => ({
			...current,
			items: [...current.items, newDraftItem()],
		}));
	}

	function removeItem(key: string): void {
		changeDraft((current) => ({
			...current,
			items:
				current.items.length > 1
					? current.items.filter((item) => item.key !== key)
					: current.items,
		}));
	}

	const computed = computedTotalCents(draft);

	function applyComputedTotal(): void {
		if (computed === null) {
			return;
		}
		totalTouched.current = false;
		setDraft((current) => ({
			...current,
			total: formatCents(computed, { showCurrency: false }),
		}));
	}

	function submit(): void {
		const parsed = parseReceiptDraft(draft);
		if (!parsed.ok) {
			setFormError(parsed.message);
			return;
		}
		setFormError(null);
		if (editing && receiptId !== null) {
			updateReceipt.mutate({ receiptId, ...parsed.input });
			return;
		}
		if (tripId !== null) {
			createReceipt.mutate(
				scanId === null
					? { tripId, ...parsed.input }
					: { tripId, scanId, ...parsed.input },
			);
		}
	}

	const canSubmit = sessionReady && !busy;

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<KeyboardAvoidingView
					behavior={Platform.OS === "ios" ? "padding" : undefined}
					style={styles.keyboardView}
				>
					<ScrollView
						style={styles.scrollView}
						contentContainerStyle={styles.scrollContent}
						keyboardShouldPersistTaps="handled"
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
							<ThemedText type="subtitle">
								{editing
									? "Edit receipt"
									: scanMode
										? "Review scanned receipt"
										: "New receipt"}
							</ThemedText>
							<ThemedText type="small" themeColor="textSecondary">
								{scanMode
									? "Check the scanned values and fix anything the parser missed. Nothing is saved until you create the receipt."
									: "Enter the printed amounts. EUR only. Drafts may not add up until you correct them; confirmation requires an exact total and payment shares."}
							</ThemedText>
						</View>

						{status === "loading" ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">
									Restoring your session…
								</ThemedText>
							</ThemedView>
						) : null}

						{status === "signed_out" || status === "error" ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">
									Sign in to add a receipt
								</ThemedText>
								<AuthButton
									label="Go to Home"
									onPress={() => router.replace("/")}
									variant="secondary"
								/>
							</ThemedView>
						) : null}

						{sessionReady &&
						(tripId === null || (editing && receiptId === null)) ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="small" style={styles.errorText}>
									This receipt link is invalid.
								</ThemedText>
							</ThemedView>
						) : null}

						{editing && detailQuery.isPending ? (
							<ThemedText type="small" themeColor="textSecondary">
								Loading receipt…
							</ThemedText>
						) : null}

						{editing && detailQuery.error !== null ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="small" style={styles.errorText}>
									{describeDomainError(detailQuery.error)}
								</ThemedText>
								<AuthButton
									label="Back"
									onPress={() => router.back()}
									variant="secondary"
								/>
							</ThemedView>
						) : null}

						{editing &&
						detailQuery.data !== undefined &&
						!detailQuery.data.canEdit ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">
									This receipt cannot be edited
								</ThemedText>
								<ThemedText type="small" themeColor="textSecondary">
									Only the host or receipt creator can change an unconfirmed
									receipt.
								</ThemedText>
								<AuthButton
									label="Back to receipt"
									onPress={() => router.back()}
									variant="secondary"
								/>
							</ThemedView>
						) : null}

						{scanLoading ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">
									Loading the scanned receipt…
								</ThemedText>
							</ThemedView>
						) : null}

						{scanPrefillFailed ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">
									Could not prefill from the scan
								</ThemedText>
								<ThemedText type="small" themeColor="textSecondary">
									Enter the receipt manually below. The photo will still be
									attached when you create the receipt.
								</ThemedText>
							</ThemedView>
						) : null}

						{scanMode && scanIssueMessages.length > 0 ? (
							<ThemedView type="backgroundElement" style={styles.card}>
								<ThemedText type="smallBold">Review scan notes</ThemedText>
								{scanIssueMessages.map((message) => (
									<ThemedText
										key={message}
										type="small"
										themeColor="textSecondary"
									>
										• {message}
									</ThemedText>
								))}
							</ThemedView>
						) : null}

						{canSubmit &&
						paramsValid &&
						scanFormReady &&
						(!editing || detailQuery.data?.canEdit === true) ? (
							<>
								<ThemedView type="backgroundElement" style={styles.card}>
									<ThemedText type="smallBold">Receipt</ThemedText>
									<View style={styles.field}>
										<ThemedText type="small" themeColor="textSecondary">
											Merchant
										</ThemedText>
										<TextInput
											accessibilityLabel="Merchant"
											autoCapitalize="words"
											maxLength={120}
											onChangeText={(merchant) =>
												changeDraft((current) => ({ ...current, merchant }))
											}
											placeholder="Trattoria"
											placeholderTextColor={theme.textSecondary}
											style={[
												styles.input,
												{
													backgroundColor: theme.background,
													color: theme.text,
													borderColor: theme.backgroundSelected,
												},
											]}
											value={draft.merchant}
										/>
									</View>
									<View style={styles.field}>
										<ThemedText type="small" themeColor="textSecondary">
											Purchase date
										</ThemedText>
										<TextInput
											accessibilityLabel="Purchase date"
											autoCapitalize="none"
											autoCorrect={false}
											maxLength={40}
											onChangeText={(purchasedAt) =>
												changeDraft((current) => ({
													...current,
													purchasedAt,
												}))
											}
											placeholder="2026-12-05"
											placeholderTextColor={theme.textSecondary}
											style={[
												styles.input,
												{
													backgroundColor: theme.background,
													color: theme.text,
													borderColor: theme.backgroundSelected,
												},
											]}
											value={draft.purchasedAt}
										/>
									</View>
								</ThemedView>

								<ThemedView type="backgroundElement" style={styles.card}>
									<View style={styles.cardHeader}>
										<ThemedText type="smallBold">Items</ThemedText>
										<Pressable
											accessibilityRole="button"
											onPress={addItem}
											style={({ pressed }) => pressed && styles.pressed}
										>
											<ThemedText type="linkPrimary">Add item</ThemedText>
										</Pressable>
									</View>

									{draft.items.map((item, index) => (
										<View key={item.key} style={styles.itemCard}>
											<View style={styles.cardHeader}>
												<ThemedText type="smallBold">
													Item {index + 1}
												</ThemedText>
												{draft.items.length > 1 ? (
													<Pressable
														accessibilityRole="button"
														accessibilityLabel={`Remove item ${index + 1}`}
														onPress={() => removeItem(item.key)}
														style={({ pressed }) => pressed && styles.pressed}
													>
														<ThemedText type="link" style={styles.errorText}>
															Remove
														</ThemedText>
													</Pressable>
												) : null}
											</View>

											<TextInput
												accessibilityLabel={`Item ${index + 1} description`}
												autoCapitalize="sentences"
												maxLength={200}
												onChangeText={(description) =>
													updateItem(item.key, { description })
												}
												placeholder="Description"
												placeholderTextColor={theme.textSecondary}
												style={[
													styles.input,
													{
														backgroundColor: theme.background,
														color: theme.text,
														borderColor: theme.backgroundSelected,
													},
												]}
												value={item.description}
											/>

											<View style={styles.amountRow}>
												<View style={styles.amountField}>
													<ThemedText type="small" themeColor="textSecondary">
														Qty
													</ThemedText>
													<TextInput
														accessibilityLabel={`Item ${index + 1} quantity`}
														keyboardType="decimal-pad"
														onChangeText={(quantity) =>
															updateItem(item.key, { quantity })
														}
														placeholder="1"
														placeholderTextColor={theme.textSecondary}
														style={[
															styles.input,
															{
																backgroundColor: theme.background,
																color: theme.text,
																borderColor: theme.backgroundSelected,
															},
														]}
														value={item.quantity}
													/>
												</View>
												<View style={styles.amountField}>
													<ThemedText type="small" themeColor="textSecondary">
														Unit price
													</ThemedText>
													<TextInput
														accessibilityLabel={`Item ${index + 1} unit price`}
														keyboardType="decimal-pad"
														onChangeText={(unitPrice) =>
															updateItem(item.key, { unitPrice })
														}
														placeholder="0.00"
														placeholderTextColor={theme.textSecondary}
														style={[
															styles.input,
															{
																backgroundColor: theme.background,
																color: theme.text,
																borderColor: theme.backgroundSelected,
															},
														]}
														value={item.unitPrice}
													/>
												</View>
												<View style={styles.amountField}>
													<ThemedText type="small" themeColor="textSecondary">
														Line total
													</ThemedText>
													<TextInput
														accessibilityLabel={`Item ${index + 1} line total`}
														keyboardType="decimal-pad"
														onChangeText={(total) =>
															updateItem(item.key, { total })
														}
														placeholder="0.00"
														placeholderTextColor={theme.textSecondary}
														style={[
															styles.input,
															{
																backgroundColor: theme.background,
																color: theme.text,
																borderColor: theme.backgroundSelected,
															},
														]}
														value={item.total}
													/>
												</View>
											</View>
											<Pressable
												accessibilityRole="button"
												onPress={() => fillLineTotal(item)}
												style={({ pressed }) => pressed && styles.pressed}
											>
												<ThemedText type="link" themeColor="textSecondary">
													Fill line total from qty × unit price
												</ThemedText>
											</Pressable>
										</View>
									))}
								</ThemedView>

								<ThemedView type="backgroundElement" style={styles.card}>
									<ThemedText type="smallBold">Extras</ThemedText>
									<View style={styles.amountRow}>
										<View style={styles.amountField}>
											<ThemedText type="small" themeColor="textSecondary">
												Tax
											</ThemedText>
											<TextInput
												accessibilityLabel="Tax"
												keyboardType="decimal-pad"
												onChangeText={(tax) =>
													changeDraft((current) => ({ ...current, tax }))
												}
												placeholder="0.00"
												placeholderTextColor={theme.textSecondary}
												style={[
													styles.input,
													{
														backgroundColor: theme.background,
														color: theme.text,
														borderColor: theme.backgroundSelected,
													},
												]}
												value={draft.tax}
											/>
										</View>
										<View style={styles.amountField}>
											<ThemedText type="small" themeColor="textSecondary">
												Tip
											</ThemedText>
											<TextInput
												accessibilityLabel="Tip"
												keyboardType="decimal-pad"
												onChangeText={(tip) =>
													changeDraft((current) => ({ ...current, tip }))
												}
												placeholder="0.00"
												placeholderTextColor={theme.textSecondary}
												style={[
													styles.input,
													{
														backgroundColor: theme.background,
														color: theme.text,
														borderColor: theme.backgroundSelected,
													},
												]}
												value={draft.tip}
											/>
										</View>
									</View>
									<View style={styles.amountRow}>
										<View style={styles.amountField}>
											<ThemedText type="small" themeColor="textSecondary">
												Service
											</ThemedText>
											<TextInput
												accessibilityLabel="Service charge"
												keyboardType="decimal-pad"
												onChangeText={(serviceCharge) =>
													changeDraft((current) => ({
														...current,
														serviceCharge,
													}))
												}
												placeholder="0.00"
												placeholderTextColor={theme.textSecondary}
												style={[
													styles.input,
													{
														backgroundColor: theme.background,
														color: theme.text,
														borderColor: theme.backgroundSelected,
													},
												]}
												value={draft.serviceCharge}
											/>
										</View>
										<View style={styles.amountField}>
											<ThemedText type="small" themeColor="textSecondary">
												Discount
											</ThemedText>
											<TextInput
												accessibilityLabel="Discount"
												keyboardType="decimal-pad"
												onChangeText={(discount) =>
													changeDraft((current) => ({
														...current,
														discount,
													}))
												}
												placeholder="0.00"
												placeholderTextColor={theme.textSecondary}
												style={[
													styles.input,
													{
														backgroundColor: theme.background,
														color: theme.text,
														borderColor: theme.backgroundSelected,
													},
												]}
												value={draft.discount}
											/>
										</View>
									</View>
								</ThemedView>

								<ThemedView type="backgroundElement" style={styles.card}>
									<View style={styles.cardHeader}>
										<ThemedText type="smallBold">Declared total</ThemedText>
										{computed === null ? null : (
											<Pressable
												accessibilityRole="button"
												onPress={applyComputedTotal}
												style={({ pressed }) => pressed && styles.pressed}
											>
												<ThemedText type="linkPrimary">
													Use {formatCents(computed)}
												</ThemedText>
											</Pressable>
										)}
									</View>
									<TextInput
										accessibilityLabel="Declared total"
										keyboardType="decimal-pad"
										onChangeText={(total) => {
											totalTouched.current = true;
											setDraft((current) => ({ ...current, total }));
										}}
										placeholder="0.00"
										placeholderTextColor={theme.textSecondary}
										style={[
											styles.input,
											{
												backgroundColor: theme.background,
												color: theme.text,
												borderColor: theme.backgroundSelected,
											},
										]}
										value={draft.total}
									/>
									<ThemedText type="small" themeColor="textSecondary">
										Computed from items and extras:{" "}
										{computed === null ? "—" : formatCents(computed)}
									</ThemedText>
								</ThemedView>

								{formError === null ? null : (
									<ThemedText type="small" style={styles.errorText}>
										{formError}
									</ThemedText>
								)}
								{actionError === null ? null : (
									<ThemedText type="small" style={styles.errorText}>
										{actionError}
									</ThemedText>
								)}

								<AuthButton
									label={editing ? "Save changes" : "Create receipt"}
									onPress={submit}
									busy={busy}
								/>
							</>
						) : null}
					</ScrollView>
				</KeyboardAvoidingView>
			</SafeAreaView>
		</ThemedView>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1 },
	safeArea: { flex: 1, width: "100%" },
	keyboardView: { flex: 1 },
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
	cardHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	itemCard: {
		gap: Spacing.two,
		padding: Spacing.three,
		borderRadius: Spacing.three,
		backgroundColor: "rgba(127,127,127,0.08)",
	},
	field: { gap: Spacing.one },
	amountRow: {
		flexDirection: "row",
		gap: Spacing.two,
	},
	amountField: { flex: 1, gap: Spacing.one },
	input: {
		minHeight: 48,
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
		fontSize: 16,
	},
	pressed: { opacity: 0.7 },
	errorText: { color: "#C3392C" },
});
