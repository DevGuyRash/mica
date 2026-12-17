/** A repeatable row needs a session identity. Only its action id is persisted. */
export interface ActionRow<T extends string> {
	readonly id: T;
	readonly key: string | symbol;
}

export type ActionLayoutEdit<T extends string> = (rows: readonly ActionRow<T>[]) => ActionRow<T>[];

/** Reinsert protected rows at their accepted slots without altering the edit's
 * order. Use the next surviving neighbor, or the previous one at the tail. */
export function preserveActionSlots<T extends string>(
	base: readonly ActionRow<T>[],
	edited: ActionRow<T>[],
	protectedKeys: ReadonlySet<ActionRow<T>["key"]>,
): ActionRow<T>[] {
	if (!protectedKeys.size) return edited;
	const surviving = new Set(edited.map(({ key }) => key));
	const before = new Map<ActionRow<T>["key"], ActionRow<T>[]>();
	let trailing: ActionRow<T>[] = [];
	let last: ActionRow<T>["key"] | undefined;
	for (const row of base) {
		if (protectedKeys.has(row.key)) trailing.push(row);
		else if (surviving.has(row.key)) {
			if (trailing.length) before.set(row.key, trailing);
			trailing = [];
			last = row.key;
		}
	}
	return last === undefined
		? [...trailing, ...edited]
		: edited.flatMap((row) => [...(before.get(row.key) ?? []), row, ...(row.key === last ? trailing : [])]);
}
