/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type UserIpHistoryLimits = {
	/** 覚えておくユーザー数の上限 (2世代の合計) */
	maxUsers: number;
	/** 覚えておくIPの総数の上限 (2世代の合計) */
	maxIps: number;
	/** 1ユーザーあたりに覚えておくIP数の上限。超えると最も古いIPから忘れる */
	maxIpsPerUser: number;
};

/**
 * ユーザーごとに記録済みのIPを、メモリ使用量に上限を設けて覚えておく。
 *
 * current と previous の2世代で持ち、current が上限の半分に達したら previous を捨てて世代交代する。
 * - previous に移ったユーザーも、次の世代交代までにアクセスがあれば current へ戻されて忘れられない
 * - 忘れるのは、previous に移ってから次の世代交代までにアクセスが無かったユーザー
 * - 取りこぼしなく覚えられるのは1世代分 (上限の半分) まで
 * - current で見つかった場合 (ほとんどのアクセス) は読み取りだけで済む
 */
export class UserIpHistory {
	private readonly maxUsersPerGeneration: number;
	private readonly maxIpsPerGeneration: number;
	private readonly maxIpsPerUser: number;

	private current = new Map<string, Set<string>>();
	private previous = new Map<string, Set<string>>();
	/** current に含まれるIPの総数 */
	private currentIpCount = 0;

	constructor(limits: UserIpHistoryLimits) {
		this.maxUsersPerGeneration = Math.floor(limits.maxUsers / 2);
		this.maxIpsPerGeneration = Math.floor(limits.maxIps / 2);
		this.maxIpsPerUser = limits.maxIpsPerUser;
		if (this.maxUsersPerGeneration < 1 || this.maxIpsPerUser < 1 || this.maxIpsPerGeneration < this.maxIpsPerUser) {
			throw new Error('invalid UserIpHistory limits');
		}
	}

	/**
	 * ユーザーのIPを覚える。
	 * @returns 覚えていなかった (記録が必要な) 場合は true
	 */
	public remember(userId: string, ip: string): boolean {
		let ips = this.current.get(userId);
		if (ips != null) {
			if (ips.has(ip)) return false;

			if (ips.size >= this.maxIpsPerUser) {
				this.deleteOldestIp(ips);
				ips.add(ip);
				return true;
			}
			if (this.currentIpCount < this.maxIpsPerGeneration) {
				ips.add(ip);
				this.currentIpCount++;
				return true;
			}

			// current にIPを増やす余地が無いので、取り出してから世代交代した先へ入れ直す
			this.current.delete(userId);
			this.currentIpCount -= ips.size;
		} else {
			ips = this.previous.get(userId);
			if (ips != null) {
				this.previous.delete(userId);
				if (ips.has(ip)) {
					this.addToCurrent(userId, ips);
					return false;
				}
			}
		}

		ips ??= new Set();
		if (ips.size >= this.maxIpsPerUser) this.deleteOldestIp(ips);
		ips.add(ip);
		this.addToCurrent(userId, ips);
		return true;
	}

	public clear(): void {
		this.current.clear();
		this.previous.clear();
		this.currentIpCount = 0;
	}

	private addToCurrent(userId: string, ips: Set<string>): void {
		if (this.current.size >= this.maxUsersPerGeneration || this.currentIpCount + ips.size > this.maxIpsPerGeneration) {
			this.previous = this.current;
			this.current = new Map();
			this.currentIpCount = 0;
		}
		this.current.set(userId, ips);
		this.currentIpCount += ips.size;
	}

	private deleteOldestIp(ips: Set<string>): void {
		const oldest = ips.values().next();
		if (!oldest.done) ips.delete(oldest.value);
	}
}
