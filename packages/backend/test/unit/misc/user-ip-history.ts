/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { UserIpHistory } from '@/misc/user-ip-history.js';
import type { UserIpHistoryLimits } from '@/misc/user-ip-history.js';

/** 2世代の中身を数え、上限 (各世代で半分ずつ) と内部のカウンターが守られていることを確認します。 */
function expectWithinLimits(history: UserIpHistory, limits: UserIpHistoryLimits) {
	const current: Map<string, Set<string>> = history['current'];
	const previous: Map<string, Set<string>> = history['previous'];
	const countIps = (generation: Map<string, Set<string>>) => [...generation.values()].reduce((sum, ips) => sum + ips.size, 0);

	for (const generation of [current, previous]) {
		expect(generation.size).toBeLessThanOrEqual(Math.floor(limits.maxUsers / 2));
		expect(countIps(generation)).toBeLessThanOrEqual(Math.floor(limits.maxIps / 2));
	}
	expect(current.size + previous.size).toBeLessThanOrEqual(limits.maxUsers);
	expect(countIps(current) + countIps(previous)).toBeLessThanOrEqual(limits.maxIps);
	expect(history['currentIpCount']).toBe(countIps(current));
	for (const [userId, ips] of current) {
		expect(previous.has(userId)).toBe(false);
		expect(ips.size).toBeLessThanOrEqual(limits.maxIpsPerUser);
	}
}

describe('UserIpHistory', () => {
	test('reports each IP of a user as new only once', () => {
		const history = new UserIpHistory({ maxUsers: 4, maxIps: 8, maxIpsPerUser: 3 });

		expect(history.remember('alice', '192.0.2.1')).toBe(true);
		expect(history.remember('alice', '192.0.2.1')).toBe(false);
		expect(history.remember('alice', '192.0.2.2')).toBe(true);
		expect(history.remember('alice', '192.0.2.1')).toBe(false);
		expect(history.remember('bob', '192.0.2.1')).toBe(true);
	});

	test('keeps remembering a user who stays active with a known IP while more users than the limit come and go', () => {
		const limits = { maxUsers: 4, maxIps: 100, maxIpsPerUser: 3 };
		const history = new UserIpHistory(limits);

		expect(history.remember('active', '192.0.2.1')).toBe(true);
		for (let i = 0; i < 20; i++) {
			expect(history.remember(`user-${i}`, '192.0.2.2')).toBe(true);
			expect(history.remember('active', '192.0.2.1')).toBe(false);
			expectWithinLimits(history, limits);
		}
	});

	test('keeps remembering a user who stays active with new IPs while more users than the limit come and go', () => {
		const limits = { maxUsers: 4, maxIps: 100, maxIpsPerUser: 3 };
		const history = new UserIpHistory(limits);

		expect(history.remember('active', '198.51.100.0')).toBe(true);
		for (let i = 1; i < 20; i++) {
			expect(history.remember(`user-${i}`, '192.0.2.2')).toBe(true);
			expect(history.remember('active', `198.51.100.${i}`)).toBe(true);
			// 忘れられていれば、直前のIPも未記録として扱われる
			expect(history.remember('active', `198.51.100.${i - 1}`)).toBe(false);
			expectWithinLimits(history, limits);
		}
	});

	test('never forgets users who keep coming round in the same order, as long as they fit in one generation', () => {
		const limits = { maxUsers: 8, maxIps: 100, maxIpsPerUser: 3 };
		const history = new UserIpHistory(limits);
		const regulars = ['alice', 'bob', 'carol'];

		let generationChanges = 0;
		let previous = history['previous'];
		for (let round = 0; round < 10; round++) {
			for (const userId of regulars) {
				expect(history.remember(userId, '192.0.2.1')).toBe(round === 0);
			}
			// 一見のユーザーを1人ずつ混ぜて世代交代を起こす (常連と合わせて1世代の上限4人に収まる)
			expect(history.remember(`visitor-${round}`, '192.0.2.1')).toBe(true);
			expectWithinLimits(history, limits);
			if (history['previous'] !== previous) generationChanges++;
			previous = history['previous'];
		}

		expect(generationChanges).toBeGreaterThanOrEqual(5);
	});

	test('still remembers a user after one generation change', () => {
		const history = new UserIpHistory({ maxUsers: 4, maxIps: 100, maxIpsPerUser: 3 });

		history.remember('idle', '192.0.2.1');
		for (let i = 0; i < 3; i++) history.remember(`user-${i}`, '192.0.2.2');

		expect(history.remember('idle', '192.0.2.1')).toBe(false);
	});

	test('forgets a user who has not been active for two generations', () => {
		const history = new UserIpHistory({ maxUsers: 4, maxIps: 100, maxIpsPerUser: 3 });

		history.remember('idle', '192.0.2.1');
		for (let i = 0; i < 4; i++) history.remember(`user-${i}`, '192.0.2.2');

		expect(history.remember('idle', '192.0.2.1')).toBe(true);
		expect(history.remember('idle', '192.0.2.1')).toBe(false);
	});

	test('remembers a limited number of IPs per user, forgetting the oldest first', () => {
		const history = new UserIpHistory({ maxUsers: 4, maxIps: 100, maxIpsPerUser: 2 });

		history.remember('alice', '192.0.2.1');
		history.remember('alice', '192.0.2.2');
		// 記録済みのIPへのアクセスでは順序を変えない
		expect(history.remember('alice', '192.0.2.1')).toBe(false);
		expect(history.remember('alice', '192.0.2.3')).toBe(true);

		expect(history.remember('alice', '192.0.2.2')).toBe(false);
		expect(history.remember('alice', '192.0.2.3')).toBe(false);
		expect(history.remember('alice', '192.0.2.1')).toBe(true);
	});

	test('changes generation when the IP count reaches the limit, without exceeding it', () => {
		const limits = { maxUsers: 100, maxIps: 6, maxIpsPerUser: 3 };
		const history = new UserIpHistory(limits);

		for (let i = 1; i <= 3; i++) history.remember('alice', `192.0.2.${i}`);
		expectWithinLimits(history, limits);

		// current のIPが上限の半分に達しているので、bob の追加で世代交代する
		expect(history.remember('bob', '192.0.2.1')).toBe(true);
		expectWithinLimits(history, limits);
		expect(history['previous'].has('alice')).toBe(true);
		expect(history['current'].has('bob')).toBe(true);

		// 既に current にいるユーザーのIPが増えるときも、上限を超えるなら世代交代する
		expect(history.remember('bob', '192.0.2.2')).toBe(true);
		expect(history.remember('carol', '192.0.2.1')).toBe(true);
		expect(history.remember('bob', '192.0.2.3')).toBe(true);
		expectWithinLimits(history, limits);
		expect(history['current'].has('bob')).toBe(true);
		expect(history.remember('carol', '192.0.2.1')).toBe(false);
	});

	test('changes generation before moving a user from the previous generation would exceed the IP limit', () => {
		const limits = { maxUsers: 4, maxIps: 8, maxIpsPerUser: 3 };
		const history = new UserIpHistory(limits);

		for (let i = 1; i <= 3; i++) history.remember('alice', `192.0.2.${i}`);
		history.remember('bob', '192.0.2.1');
		history.remember('carol', '192.0.2.1');
		history.remember('carol', '192.0.2.2');
		expectWithinLimits(history, limits);
		expect([...history['previous'].keys()]).toEqual(['alice', 'bob']);

		// carol の2件に alice の3件を足すとIP数の上限を超える
		expect(history.remember('alice', '192.0.2.1')).toBe(false);
		expectWithinLimits(history, limits);
		expect([...history['current'].keys()]).toEqual(['alice']);
		expect([...history['previous'].keys()]).toEqual(['carol']);
	});

	test('changes generation before moving a user from the previous generation would exceed the user limit', () => {
		const limits = { maxUsers: 4, maxIps: 100, maxIpsPerUser: 3 };
		const history = new UserIpHistory(limits);

		for (const userId of ['alice', 'bob', 'carol', 'dave']) history.remember(userId, '192.0.2.1');
		expect([...history['previous'].keys()]).toEqual(['alice', 'bob']);
		expect([...history['current'].keys()]).toEqual(['carol', 'dave']);

		expect(history.remember('alice', '192.0.2.1')).toBe(false);
		expectWithinLimits(history, limits);
		expect([...history['current'].keys()]).toEqual(['alice']);
		expect([...history['previous'].keys()]).toEqual(['carol', 'dave']);
	});

	test('never exceeds the limits nor reports an unseen IP as known', () => {
		const limits = { maxUsers: 6, maxIps: 8, maxIpsPerUser: 3 };
		const history = new UserIpHistory(limits);
		const seen = new Set<string>();

		let seed = 1;
		const random = (n: number) => {
			seed = (seed * 48271) % 2147483647;
			return seed % n;
		};
		for (let i = 0; i < 2000; i++) {
			const userId = `user-${random(10)}`;
			const ip = `192.0.2.${random(5)}`;
			const isNew = history.remember(userId, ip);
			if (!isNew) expect(seen.has(`${userId}/${ip}`)).toBe(true);
			seen.add(`${userId}/${ip}`);
			expectWithinLimits(history, limits);
		}
	});

	test('forgets everything on clear', () => {
		const history = new UserIpHistory({ maxUsers: 4, maxIps: 8, maxIpsPerUser: 3 });

		for (let i = 0; i < 3; i++) history.remember(`user-${i}`, '192.0.2.1');
		history.clear();

		for (let i = 0; i < 3; i++) expect(history.remember(`user-${i}`, '192.0.2.1')).toBe(true);
	});
});
