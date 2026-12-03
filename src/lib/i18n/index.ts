import en from './en.json';
import tr from './tr.json';
import type { LangCode } from '$lib/types';

const dictionaries: Record<string, Record<string, any>> = { en, tr };

export function t(key: string, lang: LangCode): string {
	const parts = key.split('.');
	const resolve = (dict: Record<string, any>): string | undefined => {
		let curr: any = dict;
		for (const p of parts) {
			if (curr && typeof curr === 'object' && p in curr) {
				curr = curr[p];
			} else {
				return undefined;
			}
		}
		return typeof curr === 'string' ? curr : undefined;
	};

	return resolve(dictionaries[lang] ?? en) ?? resolve(en) ?? key;
}
