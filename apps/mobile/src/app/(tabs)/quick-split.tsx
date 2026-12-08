import {
	type Cents,
	formatCents,
	parseAmountToCents,
	type SplitResult,
	toCents,
	ZERO_CENTS,
} from "@fairshare/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
	Pressable,
	ScrollView,
	StyleSheet,
	TextInput,
	View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AuthButton } from "@/components/auth-button";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { BottomTabInset, MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { computeQuickSplit } from "@/quick-split/calc";
import { describeDomainError } from "@/trpc/errors";
import { useTRPC } from "@/trpc/provider";

interface DraftMember {
	readonly id: string;
	readonly name: string;
}

interface DraftItem {
	readonly id: string;
	readonly description: string;
	readonly amount: string;
	readonly claimantIds: readonly string[];
}

type Calculation =
	| { readonly ok: true; readonly result: SplitResult }
	| { readonly ok: false; readonly message: string };

let localIdCounter = 0;

function nextLocalId(prefix: string): string {
	localIdCounter += 1;
	return `${prefix}_${localIdCounter}`;
}

function memberLabel(member: DraftMember, index: number): string {
	return member.name.trim().length > 0
		? member.name.trim()
		: `Person ${index + 1}`;
}

function parseCentsField(value: string): Cents {
	const trimmed = value.trim();
	return trimmed.length === 0 ? ZERO_CENTS : parseAmountToCents(trimmed);
}

export default function QuickSplitScreen() {
	const theme = useTheme();
	const trpc = useTRPC();
	const queryClient = useQueryClient();
	const [members, setMembers] = useState<DraftMember[]>([
		{ id: nextLocalId("member"), name: "" },
		{ id: nextLocalId("member"), name: "" },
	]);
	const [items, setItems] = useState<DraftItem[]>([
		{
			id: nextLocalId("item"),
			description: "",
			amount: "",
			claimantIds: [],
		},
	]);
	const [tax, setTax] = useState("");
	const [tip, setTip] = useState("");
	const [title, setTitle] = useState("");
	const [merchant, setMerchant] = useState("");
	const [purchasedAt, setPurchasedAt] = useState("");
	const [savedTotal, setSavedTotal] = useState<Cents | null>(null);
	const saveSplit = useMutation({
		...trpc.quickSplit.save.mutationOptions(),
		onSuccess: (split) => {
			setSavedTotal(split.totalCents);
			void queryClient.invalidateQueries({
				queryKey: trpc.quickSplit.list.queryKey(),
			});
		},
	});
	const signature = JSON.stringify({
		members,
		items,
		tax,
		tip,
		title,
		merchant,
		purchasedAt,
	});
	const savedSignature = useRef(signature);
	useEffect(() => {
		const changed = savedSignature.current !== signature;
		savedSignature.current = signature;
		if (changed) {
			setSavedTotal(null);
		}
	}, [signature]);
	const saveError =
		saveSplit.error === null ? null : describeDomainError(saveSplit.error);

	function calculate(): Calculation {
		if (members.length === 0) {
			return { ok: false, message: "Add at least one person." };
		}
		try {
			const quickItems = items.map((item) => ({
				id: item.id,
				description: item.description,
				totalCents: parseCentsField(item.amount),
				claimantIds: item.claimantIds,
			}));
			return {
				ok: true,
				result: computeQuickSplit({
					members,
					items: quickItems,
					taxCents: parseCentsField(tax),
					tipCents: parseCentsField(tip),
				}),
			};
		} catch (error) {
			return {
				ok: false,
				message:
					error instanceof RangeError
						? error.message
						: "Enter valid amounts and try again.",
			};
		}
	}

	const calculation = calculate();
	const canSave = calculation.ok && calculation.result.totalCents > 0;

	function saveToHistory(): void {
		if (!canSave) {
			return;
		}
		saveSplit.mutate({
			...(title.trim().length === 0 ? {} : { title: title.trim() }),
			...(merchant.trim().length === 0 ? {} : { merchant: merchant.trim() }),
			...(purchasedAt.trim().length === 0
				? {}
				: { purchasedAt: purchasedAt.trim() }),
			members: members.map((member, index) => ({
				id: member.id,
				name: memberLabel(member, index),
			})),
			items: items.map((item, index) => ({
				id: item.id,
				description: item.description.trim() || `Item ${index + 1}`,
				totalCents: parseCentsField(item.amount),
				claimantIds: [...item.claimantIds],
			})),
			taxCents: parseCentsField(tax),
			tipCents: parseCentsField(tip),
		});
	}

	function addMember(): void {
		setMembers((current) => [
			...current,
			{ id: nextLocalId("member"), name: "" },
		]);
	}

	function updateMember(id: string, name: string): void {
		setMembers((current) =>
			current.map((member) =>
				member.id === id ? { ...member, name } : member,
			),
		);
	}

	function removeMember(id: string): void {
		setMembers((current) => current.filter((member) => member.id !== id));
		setItems((current) =>
			current.map((item) => ({
				...item,
				claimantIds: item.claimantIds.filter((memberId) => memberId !== id),
			})),
		);
	}

	function addItem(): void {
		setItems((current) => [
			...current,
			{
				id: nextLocalId("item"),
				description: "",
				amount: "",
				claimantIds: [],
			},
		]);
	}

	function updateItem(
		id: string,
		patch: Partial<Pick<DraftItem, "description" | "amount">>,
	): void {
		setItems((current) =>
			current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
		);
	}

	function removeItem(id: string): void {
		setItems((current) => current.filter((item) => item.id !== id));
	}

	function toggleClaimant(itemId: string, memberId: string): void {
		setItems((current) =>
			current.map((item) => {
				if (item.id !== itemId) {
					return item;
				}
				const selected = item.claimantIds.includes(memberId);
				return {
					...item,
					claimantIds: selected
						? item.claimantIds.filter((id) => id !== memberId)
						: [...item.claimantIds, memberId],
				};
			}),
		);
	}

	function claimEveryone(itemId: string): void {
		const allMemberIds = members.map((member) => member.id);
		setItems((current) =>
			current.map((item) =>
				item.id === itemId ? { ...item, claimantIds: allMemberIds } : item,
			),
		);
	}

	function clearClaimants(itemId: string): void {
		setItems((current) =>
			current.map((item) =>
				item.id === itemId ? { ...item, claimantIds: [] } : item,
			),
		);
	}

	return (
		<ThemedView style={styles.container}>
			<SafeAreaView style={styles.safeArea}>
				<ScrollView
					style={styles.scrollView}
					contentContainerStyle={styles.scrollContent}
					keyboardShouldPersistTaps="handled"
				>
					<View style={styles.header}>
						<ThemedText type="subtitle">Quick receipt</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							Split one receipt between local names. You can save the result to
							your account history.
						</ThemedText>
					</View>

					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">Receipt information</ThemedText>
						<View style={styles.field}>
							<ThemedText type="small" themeColor="textSecondary">
								Name this receipt (optional)
							</ThemedText>
							<TextInput
								accessibilityLabel="Quick split title"
								maxLength={80}
								onChangeText={setTitle}
								placeholder="Dinner, groceries, …"
								placeholderTextColor={theme.textSecondary}
								style={[
									styles.input,
									{
										backgroundColor: theme.background,
										color: theme.text,
										borderColor: theme.backgroundSelected,
									},
								]}
								value={title}
							/>
						</View>
						<View style={styles.field}>
							<ThemedText type="small" themeColor="textSecondary">
								Merchant or place (optional)
							</ThemedText>
							<TextInput
								accessibilityLabel="Receipt merchant"
								maxLength={120}
								onChangeText={setMerchant}
								placeholder="Cafe, restaurant, shop"
								placeholderTextColor={theme.textSecondary}
								style={[
									styles.input,
									{
										backgroundColor: theme.background,
										color: theme.text,
										borderColor: theme.backgroundSelected,
									},
								]}
								value={merchant}
							/>
						</View>
						<View style={styles.field}>
							<ThemedText type="small" themeColor="textSecondary">
								Purchase date (optional)
							</ThemedText>
							<TextInput
								accessibilityLabel="Receipt purchase date"
								autoCapitalize="none"
								maxLength={10}
								onChangeText={setPurchasedAt}
								placeholder="YYYY-MM-DD"
								placeholderTextColor={theme.textSecondary}
								style={[
									styles.input,
									{
										backgroundColor: theme.background,
										color: theme.text,
										borderColor: theme.backgroundSelected,
									},
								]}
								value={purchasedAt}
							/>
						</View>
					</ThemedView>

					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">People</ThemedText>
						{members.map((member, index) => (
							<View key={member.id} style={styles.personRow}>
								<TextInput
									accessibilityLabel={`Person ${index + 1} name`}
									autoCapitalize="words"
									maxLength={40}
									onChangeText={(value) => updateMember(member.id, value)}
									placeholder={`Person ${index + 1}`}
									placeholderTextColor={theme.textSecondary}
									style={[
										styles.input,
										styles.flexInput,
										{
											backgroundColor: theme.background,
											color: theme.text,
											borderColor: theme.backgroundSelected,
										},
									]}
									value={member.name}
								/>
								<Pressable
									accessibilityRole="button"
									accessibilityLabel={`Remove person ${index + 1}`}
									onPress={() => removeMember(member.id)}
									style={({ pressed }) => pressed && styles.pressed}
								>
									<ThemedText type="link" style={styles.errorText}>
										Remove
									</ThemedText>
								</Pressable>
							</View>
						))}
						<AuthButton
							label="Add person"
							onPress={addMember}
							variant="secondary"
						/>
					</ThemedView>

					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">Items</ThemedText>
						<ThemedText type="small" themeColor="textSecondary">
							Enter each item, then tap the people who shared it.
						</ThemedText>
						{items.map((item, index) => (
							<View key={item.id} style={styles.itemCard}>
								<View style={styles.itemHeaderRow}>
									<TextInput
										accessibilityLabel={`Item ${index + 1} description`}
										maxLength={80}
										onChangeText={(value) =>
											updateItem(item.id, { description: value })
										}
										placeholder={`Item ${index + 1}`}
										placeholderTextColor={theme.textSecondary}
										style={[
											styles.input,
											styles.flexInput,
											{
												backgroundColor: theme.background,
												color: theme.text,
												borderColor: theme.backgroundSelected,
											},
										]}
										value={item.description}
									/>
									<TextInput
										accessibilityLabel={`Item ${index + 1} amount`}
										keyboardType="decimal-pad"
										maxLength={12}
										onChangeText={(value) =>
											updateItem(item.id, { amount: value })
										}
										placeholder="0.00"
										placeholderTextColor={theme.textSecondary}
										style={[
											styles.input,
											styles.amountInput,
											{
												backgroundColor: theme.background,
												color: theme.text,
												borderColor: theme.backgroundSelected,
											},
										]}
										value={item.amount}
									/>
								</View>
								<View style={styles.chipRow}>
									{members.map((member, memberIndex) => {
										const selected = item.claimantIds.includes(member.id);
										return (
											<Pressable
												key={member.id}
												accessibilityRole="button"
												accessibilityState={{ selected }}
												onPress={() => toggleClaimant(item.id, member.id)}
												style={[
													styles.chip,
													{
														backgroundColor: selected
															? theme.backgroundSelected
															: theme.background,
														borderColor: selected
															? theme.accent
															: theme.backgroundSelected,
													},
												]}
											>
												<ThemedText
													type="small"
													style={selected ? { color: theme.accent } : undefined}
												>
													{memberLabel(member, memberIndex)}
												</ThemedText>
											</Pressable>
										);
									})}
								</View>
								<View style={styles.itemActions}>
									<Pressable
										accessibilityRole="button"
										onPress={() => claimEveryone(item.id)}
										style={({ pressed }) => pressed && styles.pressed}
									>
										<ThemedText type="linkPrimary">Everyone</ThemedText>
									</Pressable>
									<Pressable
										accessibilityRole="button"
										onPress={() => clearClaimants(item.id)}
										style={({ pressed }) => pressed && styles.pressed}
									>
										<ThemedText type="link">Clear</ThemedText>
									</Pressable>
									<Pressable
										accessibilityRole="button"
										onPress={() => removeItem(item.id)}
										style={({ pressed }) => pressed && styles.pressed}
									>
										<ThemedText type="link" style={styles.errorText}>
											Remove item
										</ThemedText>
									</Pressable>
								</View>
							</View>
						))}
						<AuthButton
							label="Add item"
							onPress={addItem}
							variant="secondary"
						/>
					</ThemedView>

					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">Tax and tip</ThemedText>
						<View style={styles.twoFieldRow}>
							<View style={styles.field}>
								<ThemedText type="small" themeColor="textSecondary">
									Tax
								</ThemedText>
								<TextInput
									accessibilityLabel="Tax amount"
									keyboardType="decimal-pad"
									maxLength={12}
									onChangeText={setTax}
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
									value={tax}
								/>
							</View>
							<View style={styles.field}>
								<ThemedText type="small" themeColor="textSecondary">
									Tip
								</ThemedText>
								<TextInput
									accessibilityLabel="Tip amount"
									keyboardType="decimal-pad"
									maxLength={12}
									onChangeText={setTip}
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
									value={tip}
								/>
							</View>
						</View>
					</ThemedView>

					<ThemedView type="backgroundElement" style={styles.card}>
						<ThemedText type="smallBold">Result</ThemedText>
						{calculation.ok ? (
							<>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Items
									</ThemedText>
									<ThemedText type="small">
										{formatCents(calculation.result.itemsCents)}
									</ThemedText>
								</View>
								<View style={styles.amountLine}>
									<ThemedText type="small" themeColor="textSecondary">
										Tax and tip
									</ThemedText>
									<ThemedText type="small">
										{formatCents(calculation.result.extrasCents)}
									</ThemedText>
								</View>
								<View style={[styles.amountLine, styles.totalLine]}>
									<ThemedText type="smallBold">Total</ThemedText>
									<ThemedText type="smallBold">
										{formatCents(calculation.result.totalCents)}
									</ThemedText>
								</View>
								<View style={styles.divider} />
								{members.map((member, index) => {
									const share = calculation.result.participants[index];
									if (share === undefined) {
										return null;
									}
									return (
										<View key={member.id} style={styles.amountLine}>
											<ThemedText type="smallBold">
												{memberLabel(member, index)}
											</ThemedText>
											<ThemedText type="smallBold">
												{formatCents(share.totalCents)}
											</ThemedText>
										</View>
									);
								})}
								{calculation.result.unclaimedItemsCents +
									calculation.result.unclaimedExtrasCents >
								0 ? (
									<>
										<View style={styles.divider} />
										<View style={styles.amountLine}>
											<ThemedText type="small" style={styles.warningText}>
												Unclaimed
											</ThemedText>
											<ThemedText type="small" style={styles.warningText}>
												{formatCents(
													toCents(
														calculation.result.unclaimedItemsCents +
															calculation.result.unclaimedExtrasCents,
													),
												)}
											</ThemedText>
										</View>
										<ThemedText type="small" themeColor="textSecondary">
											Assign the remaining items to include them in a person's
											total.
										</ThemedText>
									</>
								) : null}
							</>
						) : (
							<ThemedText type="small" style={styles.errorText}>
								{calculation.message}
							</ThemedText>
						)}
						<AuthButton
							label={savedTotal === null ? "Save to account history" : "Saved"}
							onPress={saveToHistory}
							busy={saveSplit.isPending}
							disabled={!canSave || savedTotal !== null}
						/>
						{savedTotal === null ? null : (
							<ThemedText type="small" themeColor="textSecondary">
								Saved {formatCents(savedTotal)} to your account history.
							</ThemedText>
						)}
						{saveError === null ? null : (
							<ThemedText type="small" style={styles.errorText}>
								{saveError}
							</ThemedText>
						)}
					</ThemedView>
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
		paddingBottom: BottomTabInset + Spacing.four,
		gap: Spacing.three,
	},
	header: { gap: Spacing.two, marginBottom: Spacing.two },
	card: {
		gap: Spacing.three,
		padding: Spacing.four,
		borderRadius: Spacing.four,
	},
	personRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	itemCard: {
		gap: Spacing.two,
		paddingTop: Spacing.three,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	itemHeaderRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: Spacing.two,
	},
	flexInput: { flex: 1 },
	amountInput: { width: 100, textAlign: "right" },
	input: {
		minHeight: 44,
		borderWidth: 1,
		borderRadius: Spacing.two,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.two,
		fontSize: 16,
	},
	chipRow: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: Spacing.two,
	},
	chip: {
		borderWidth: 1,
		borderRadius: Spacing.three,
		paddingHorizontal: Spacing.three,
		paddingVertical: Spacing.one,
	},
	itemActions: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: Spacing.three,
	},
	twoFieldRow: {
		flexDirection: "row",
		gap: Spacing.three,
	},
	field: { flex: 1, gap: Spacing.one },
	amountLine: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: Spacing.three,
	},
	totalLine: {
		paddingTop: Spacing.two,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: "rgba(127,127,127,0.3)",
	},
	divider: {
		height: StyleSheet.hairlineWidth,
		backgroundColor: "rgba(127,127,127,0.3)",
	},
	warningText: { color: "#C3392C" },
	errorText: { color: "#C3392C" },
	pressed: { opacity: 0.7 },
});
