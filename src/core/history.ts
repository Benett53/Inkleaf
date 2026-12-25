/** Undo stack of immutable states. */
export class History<T> {
	private past: T[] = [];
	private future: T[] = [];

	constructor(
		public current: T,
		private limit = 200,
	) {}

	get canUndo(): boolean {
		return this.past.length > 0;
	}

	get canRedo(): boolean {
		return this.future.length > 0;
	}

	push(state: T): void {
		this.past.push(this.current);
		if (this.past.length > this.limit) this.past.shift();
		this.future = [];
		this.current = state;
	}

	undo(): boolean {
		const state = this.past.pop();
		if (state === undefined) return false;
		this.future.push(this.current);
		this.current = state;
		return true;
	}

	redo(): boolean {
		const state = this.future.pop();
		if (state === undefined) return false;
		this.past.push(this.current);
		this.current = state;
		return true;
	}

	/** Rewrites every state, for changes that must not become undo steps of their own. */
	transform(change: (state: T) => T): void {
		this.past = this.past.map(change);
		this.future = this.future.map(change);
		this.current = change(this.current);
	}

	reset(state: T): void {
		this.past = [];
		this.future = [];
		this.current = state;
	}
}
