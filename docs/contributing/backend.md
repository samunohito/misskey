# Backend

バックエンド・データベースの実装・レビューを行う人向け。

[Contribution guide](../../CONTRIBUTING.md)

## Nest

### Nest Service Circular dependency / Nestでサービスの循環参照でエラーが起きた場合

#### forwardRef
まずは簡単に`forwardRef`を試してみる

```typescript
export class FooService {
	constructor(
		@Inject(forwardRef(() => BarService))
		private barService: BarService
	) {
	}
}
```

#### OnModuleInit
できなければ`OnModuleInit`を使う

`moduleRef.get(BarService.name)` は文字列トークンで解決するため、`BarService` の通常の登録に加え、同じモジュールの `providers` に alias を登録する必要がある。Misskey では [CoreModule](../../packages/backend/src/core/CoreModule.ts) に登録している。

```typescript
providers: [
	BarService,
	{ provide: BarService.name, useExisting: BarService },
],
```

```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { BarService } from '@/core/BarService';

@Injectable()
export class FooService implements OnModuleInit {
	private barService: BarService // constructorから移動してくる

	constructor(
		private moduleRef: ModuleRef,
	) {
	}

	async onModuleInit() {
		this.barService = this.moduleRef.get(BarService.name);
	}

	public async niceMethod() {
		return await this.barService.incredibleMethod({ hoge: 'fuga' });
	}
}
```

##### Service Unit Test
テストで`onModuleInit`を呼び出す必要がある

```typescript
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Mocked } from 'vitest';
// import ...

describe('test', () => {
	let app: TestingModule;
	let fooService: FooService; // for test case
	let barService: Mocked<BarService>; // for test case

	beforeEach(async () => {
		app = await Test.createTestingModule({
			imports: ...,
			providers: [
				FooService,
				{ // mockする (mockは必須ではないかもしれない)
					provide: BarService,
					useFactory: () => ({
						incredibleMethod: vi.fn(),
					}),
				},
				{ // Provideにする
					provide: BarService.name,
					useExisting: BarService,
				},
			],
		})
			.useMocker(...
			.compile();

		fooService = app.get<FooService>(FooService);
		barService = app.get<BarService>(BarService) as Mocked<BarService>;

		// onModuleInitを実行する
		await fooService.onModuleInit();
	});

	test('nice', async () => {
		await fooService.niceMethod();

		expect(barService.incredibleMethod).toHaveBeenCalled();
		expect(barService.incredibleMethod.mock.lastCall![0])
			.toEqual({ hoge: 'fuga' });
	});
})
```

## API

### エンドポイントの登録
`packages/backend/src/server/api/endpoints/` に `Endpoint` クラスで実装した API は自動では収集されない。`src/server/api/endpoint-list.ts` に 1 行足して登録する。

```ts
export * as 'foo/bar' from './endpoints/foo/bar.js';
```

- 登録が漏れるとルートが作られず、`/api/foo/bar` は 404 になる。api.json と misskey-js の型にも出ない。
- `EndpointsModule` は `endpoint-list.ts` から provider を作るので、module への登録は要らない。
- `ApiServerService.ts` で直接登録しているルート (`signup`、`signin-flow` など) は `endpoint-list.ts` を通らない。下記の認証・権限の判定 (`ApiCallService.ts`) も api.json への掲載も対象外になる。

### 認証・権限
`meta` の次の項目は `src/server/api/ApiCallService.ts` の `call()` が判定する。

- `requireCredential`: 省略時は `false` で、未ログインでも呼べる (`me` が `null` になる)。凍結されたユーザーも拒否されない。`true` にすると、未ログインは 401 (`CREDENTIAL_REQUIRED`)、凍結されたユーザーは 403 (`YOUR_ACCOUNT_SUSPENDED`) になる。
- `requireModerator` / `requireAdmin`: モデレーターか管理者のロール / 管理者のロールを持つユーザーだけが呼べる。未ログインは 401、ロールが足りなければ 403 (`ROLE_PERMISSION_DENIED`)。`meta.rootUserId` のユーザーはロールに関係なく通る。
- `requiredRolePolicy`: 指定したロールポリシーが有効なユーザーだけが呼べる。未ログインのリクエストは既定のポリシーで判定し、無効なら 403 (`ROLE_PERMISSION_DENIED`) を返す。管理者ロールと `meta.rootUserId` のユーザーは通る。未ログインで使わせない API には `requireCredential: true` も付ける。
- `kind`: アクセストークン (アプリや MiAuth で発行したもの) で呼ばれたとき、トークンの権限に `kind` が無ければ 403 (`PERMISSION_DENIED`) になる。`kind` が無く、ログインが必須の API はアクセストークンでは呼べない。値は misskey-js の `permissions` (`packages/misskey-js/src/consts.ts`) から選ぶ。`requireCredential` / `requireModerator` / `requireAdmin` を `true` にすると、`secure: true` でない限り型の上で `kind` が必須になる (`endpoints.ts` の `IEndpointMeta`)。
- `prohibitMoved: true`: アカウントを移行済みのユーザーは 403 になる。移行後のアカウントにさせたくない書き込み系の API に付ける。
- `secure: true`: アカウント自身のトークン (Misskey の Web クライアントが使うもの) でだけ呼べる。アクセストークンと未ログインのリクエストは 400 (`ACCESS_DENIED`) になる。

### エラー
- クライアントに返すエラーは `meta.errors` に定義し、`throw new ApiError(meta.errors.<key>)` で投げる。`meta.errors` に無いと api.json に載らず、クライアントは返りうる `code` / `id` を事前に知れない。
- `ApiError` はそのまま返る。ステータスは `httpStatusCode` を指定すればその値で、指定しなければ `kind` で決まる (既定の `client` は 400、`permission` は 403、`server` は 500)。
- `ApiError` 以外の例外はログと telemetry に記録され、500 (`INTERNAL_ERROR`) になる。想定外の失敗を `ApiError` で包むと記録されなくなるので、素の `Error` のまま投げる。

### `paramDef` の format
`paramDef` の検証に使う Ajv に登録している format は `misskey:id` だけ (`src/server/api/endpoint-base.ts`)。`res` で使う `id` / `date-time` / `url` などを `paramDef` に書くと、`Endpoint` のコンストラクタの `ajv.compile()` が `unknown format` の例外を投げ、サーバーが起動しない。api.json と misskey-js の生成は endpoint を生成しないので、この段階では気付かない。

### Misskey.jsの型生成
```bash
pnpm build-misskey-js-with-types
```

- endpoint の追加・削除・改名、`meta` や `paramDef` の変更、`src/models/json-schema/` の変更をしたら実行する。
- `.config/` の設定ファイル (既定は `default.yml`) を読む。DB には接続しない。
- 生成された `packages/misskey-js/src/autogen/` と `packages/misskey-js/etc/misskey-js.api.md` の差分を commit に含める。
- CI は 2 つの workflow で検査する。`check-misskey-js-autogen.yml` は `packages/backend/` を変えた PR で `src/autogen/` を生成し直し、commit されたものと違えば失敗する。`api-misskey-js.yml` は `packages/misskey-js/` を変えた PR で API report を作り、`etc/misskey-js.api.md` と違えば失敗する。

## SQL / TypeORM

### INSERTするときにはsaveではなくinsertを使用する
#6441

### placeholder
SQLをクエリビルダで組み立てる際、使用するプレースホルダは重複してはならない
例えば
``` ts
query.andWhere(new Brackets(qb => {
	for (const type of ps.fileType) {
		qb.orWhere(`:type = ANY(note.attachedFileTypes)`, { type: type });
	}
}));
```
と書くと、ループ中で`type`というプレースホルダが複数回使われてしまいおかしくなる
だから次のようにする必要がある
```ts
query.andWhere(new Brackets(qb => {
	for (const type of ps.fileType) {
		const i = ps.fileType.indexOf(type);
		qb.orWhere(`:type${i} = ANY(note.attachedFileTypes)`, { [`type${i}`]: type });
	}
}));
```

### Not `null` in TypeORM
```ts
const foo = await Foos.findOne({
	bar: Not(null)
});
```
のようなクエリ(`bar`が`null`ではない)は期待通りに動作しない。
次のようにします:
```ts
const foo = await Foos.findOne({
	bar: Not(IsNull())
});
```

### `null` in SQL
SQLを発行する際、パラメータが`null`になる可能性のある場合はSQL文を出し分けなければならない
例えば
``` ts
query.where('file.folderId = :folderId', { folderId: ps.folderId });
```
という処理で、`ps.folderId`が`null`だと結果的に`file.folderId = null`のようなクエリが発行されてしまい、これは正しいSQLではないので期待した結果が得られない
だから次のようにする必要がある
``` ts
if (ps.folderId) {
	query.where('file.folderId = :folderId', { folderId: ps.folderId });
} else {
	query.where('file.folderId IS NULL');
}
```

### `[]` in SQL
クエリビルダの文字列条件の `IN (:...ids)` に空の配列を渡すと、`user.id IN ()` という正しくない SQL が発行され、クエリがエラーになる。空になりうる場合は SQL を出し分ける。
``` ts
if (userIds.length === 0) return [];

const users = await this.usersRepository.createQueryBuilder('user')
	.where('user.id IN (:...userIds)', { userIds })
	.getMany();
```
空の配列を「絞り込まない」の意味で扱う場合は、`if (ids.length > 0) query.andWhere(...)` のように条件ごと付け外しする。

オブジェクト形式の条件に渡す TypeORM の `In()` (`findBy({ id: In(userIds) })` や `where({ id: In(userIds) })`) は、空の配列を `0=1` に変換する。エラーにはならず、一致する行が無くなる。

### 配列のインデックス in SQL
SQLでは配列のインデックスは**1始まり**。
`[a, b, c]`の `a`にアクセスしたいなら`[0]`ではなく`[1]`と書く

### null IN
nullが含まれる可能性のあるカラムにINするときは、そのままだとおかしくなるのでORなどでnullのハンドリングをしよう。

## Migration作成方法
migration は `packages/backend/migration/` に ESM の `.js` ファイルとして置く (`ormconfig.js` は `migration/*.js` だけを読む)。エンティティ (`src/models/`) を変えたら、エンティティと DB の差分から migration を生成する。`up()` と `down()` は両方実装する。

### 専用の DB を用意する
生成と検証は、開発用の DB ともテスト用の DB とも別の、消えてよい空の DB で行う。

- `migration:generate` は接続先 DB のスキーマとエンティティの差分を出力する。DB のスキーマが既存の migration を適用した状態と違うと (別ブランチの migration を適用した開発用 DB など)、今回の変更と無関係な DDL が混ざる。
- unit / E2E テストは接続先 DB のスキーマを作り直す (`dropSchema` / `synchronize`)。テスト用の DB を使うと、migration の履歴と実際のスキーマが食い違う。

`pnpm migrate` / `pnpm revert` / `migration:generate` / `check-migrations` は、どれも `packages/backend/ormconfig.js` を通して `.config/` の設定ファイルにある DB に接続する。設定ファイルは環境変数 `MISSKEY_CONFIG_YML` で選ぶ (`.config/` からの相対パス。未設定なら `.config/default.yml`)。

1. 専用の PostgreSQL コンテナを起動する。CI の migration テストと同じイメージを使い、ポートは開発用 (5432) やテスト用 (54312) と重ならないものにする。
   ```sh
   docker run -d --name misskey-migration-db -p 127.0.0.1:54313:5432 -e POSTGRES_DB=misskey-migration -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18
   ```
2. 起動を待つ。次のコマンドが `accepting connections` を表示するまで繰り返す。`-h 127.0.0.1` は、初期化中の一時サーバー (TCP を受け付けない) を準備完了と取り違えないために付ける。
   ```sh
   docker exec misskey-migration-db pg_isready -h 127.0.0.1 -U postgres
   ```
3. 設定ファイルを作る。CI と同じ `.github/misskey/test.yml` をコピーし、`db` を手順 1 のコンテナに合わせる (`port` は `-p` のホスト側、`db` は `POSTGRES_DB`)。
   ```sh
   cp .github/misskey/test.yml .config/migration.yml
   ```
   ```yaml
   db:
     host: 127.0.0.1
     port: 54313
     db: misskey-migration
     user: postgres
     pass: ''
   ```
4. 以降のコマンドを実行する端末で `MISSKEY_CONFIG_YML` を設定する。設定し忘れると、開発用の DB (`.config/default.yml`) に対して実行される。
   ```sh
   export MISSKEY_CONFIG_YML=migration.yml
   ```

Windows では、PowerShell なら `$env:MISSKEY_CONFIG_YML = 'migration.yml'`、コマンドプロンプトなら `set MISSKEY_CONFIG_YML=migration.yml` で設定する。`docker` のコマンドは 1 行で書いてあるのでそのまま使える。

### 生成と検証
リポジトリルートで、上で `MISSKEY_CONFIG_YML` を設定した端末から実行する。

1. ビルドする。TypeORM の CLI はビルド済みのエンティティと設定の読み込み (`packages/backend/built/`) を使うので、エンティティを変えるたびにビルドし直す。`pnpm build-pre` は設定の読み込みに要るリポジトリルートの `built/meta.json` を作る。2 回目からは `pnpm --filter backend build` だけでよい。
   ```sh
   pnpm build-pre
   pnpm --filter backend... build
   ```
2. 既存の migration を適用する。
   ```sh
   pnpm migrate
   ```
3. migration を生成する。`<PascalName>` は変更内容を表す名前にする。
   ```sh
   pnpm --filter backend exec typeorm migration:generate -d ormconfig.js -o --esm migration/<PascalName>
   ```
   - ワークスペースにインストール済みの TypeORM CLI を使う。設定ファイルと出力先は `packages/backend/` 基準で解決され、生成ファイルは `packages/backend/migration/` に配置される
   - `-o` (`--outputJs`) で JS 形式、`--esm` で ESM 形式に生成する。Misskey の既存 migration はすべて ESM JS なので両方のオプションが必要
4. 生成された SQL を読む。
   - 今回の変更と無関係な DDL があれば消す。
   - `DROP` があれば意図したものか確かめる。列名の変更は下の「列名の変更」を参照。
   - 冒頭に既存の migration と同じ SPDX ヘッダーを足す (`node scripts/check-spdx.mjs --fix` で補える)。生成された JSDoc (`@typedef` / `@implements`) は既存の migration に合わせて消す。
5. 適用して、エンティティとの差が残っていないか確かめる。`check-migrations` は差があれば、その DDL を表示して失敗する。
   ```sh
   pnpm migrate
   pnpm --filter backend check-migrations
   ```
6. `down()` を確かめる。`pnpm revert` は最後に適用した migration を 1 つ戻す。CI の migration テスト (`.github/workflows/test-backend.yml` の `migration` ジョブ) は空の DB に `migrate` と `check-migrations` を実行するだけで、`down()` は実行しない。
   ```sh
   pnpm revert
   pnpm migrate
   ```
7. 終わったらコンテナを DB のデータごと消し、`MISSKEY_CONFIG_YML` を解除する (`unset MISSKEY_CONFIG_YML`、PowerShell では `Remove-Item Env:MISSKEY_CONFIG_YML`)。やり直すときも消してから手順 1 に戻る。
   ```sh
   docker rm -f -v misskey-migration-db
   ```

手書きの SQL だけで済む変更は、DB に接続しない `migration:create` で空の雛形を作れる。雛形には `name` プロパティが無いので、既存の migration に合わせてクラス名と同じ値で足す。
```sh
pnpm --filter backend exec typeorm migration:create -o --esm migration/<PascalName>
```

### 列名の変更
TypeORM がエンティティの列名の変更を `RENAME COLUMN` として出力するのは、テーブルの列数が変わらず、相手側に名前・型・NULL 可否・UNIQUE がすべて一致する列の無い列が、エンティティ側と DB 側に 1 つずつだけあるときに限られる (`typeorm/schema-builder/RdbmsSchemaBuilder.js` の `renameColumns`)。同じテーブルで列の追加・削除や別の列の型の変更を同時にする、複数の列の名前を同時に変える、といった場合は `DROP COLUMN` と `ADD COLUMN` になり、そのまま適用すると列のデータが消える。生成された SQL を読み、改名のつもりなら `ALTER TABLE "t" RENAME COLUMN "old" TO "new"` (`down()` は逆向き) に書き直す。

### 既存の行があるテーブルを変えるとき
CI の migration テストは空の DB に migration を適用するだけなので、行の有無やテーブルの大きさで結果が変わる問題 (下の `NOT NULL` の追加、enum の値の削除、ロック) は見つからない。

- `NOT NULL` の列を足すときは、`DEFAULT` を付けるか、「NULL 可で追加 → `UPDATE` で値を埋める → `SET NOT NULL`」の 3 段に分ける。`DEFAULT` 無しで足すと、行のあるテーブルでは `ALTER TABLE` が失敗する。
- enum の値を足すだけなら、TypeORM は `ALTER TYPE ... ADD VALUE` を出力する。`pnpm migrate` は既定では未適用の migration をまとめて 1 つのトランザクションで実行するので、足した値を同じ migration や同時に適用される後続の migration で使うと失敗する (PostgreSQL は、追加した enum の値をコミット前に使わせない)。
- enum の値を削除・変更すると、TypeORM は型を作り直す SQL (`RENAME` → `CREATE TYPE` → `ALTER COLUMN ... USING` → `DROP TYPE`) を出力する。消す値を持つ行が残っているとキャストが失敗するので、先にその行を別の値へ `UPDATE` するか削除する。それが重い・できない場合は値を削除しないでおく。値を足した migration の `down()` も同じで、その値を使っている行を退避してから型を戻す。
- enum の型を作り直すとき、列に `DEFAULT` があれば `ALTER COLUMN ... DROP DEFAULT` と `SET DEFAULT` で挟む。配列の列は `"..."[]` へキャストする。`migration:generate` は、値を足した migration の `down()` に `DROP DEFAULT` / `SET DEFAULT` を出力しないので、`DEFAULT` のある列では手で足す。
- 値を埋める `UPDATE` は、途中で失敗して再実行しても同じ結果になるように書く (`WHERE col IS NULL` など)。
- 大きいテーブル (`note` など) への `CREATE INDEX` は、作成が終わるまでテーブルへの書き込みを止める。全行の `UPDATE` や `SET NOT NULL` (全行を走査する) も長くロックを取る。次の `CREATE INDEX CONCURRENTLY` を検討し、本番への影響を PR に書く。
- 元に戻せない変換 (情報が落ちる型の変更やデータの統合など) は、`down()` に戻せない旨をコメントで書き、スキーマだけは戻す。

### `CREATE INDEX CONCURRENTLY`
PostgreSQL は `CREATE INDEX CONCURRENTLY` をトランザクションの中で実行できない。`ormconfig.js` は、環境変数 `MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1` のときだけ migration を 1 つずつ別のトランザクションで実行し (`migrationsTransactionMode: 'each'`)、それ以外は未適用の migration 全体を 1 つのトランザクションで実行する (`'all'`)。

- `migration/1745378064470-composite-note-index.js` と同じ形で書く。クラスに `transaction = isConcurrentIndexMigrationEnabled ? false : undefined;` を書き、`up()` と `down()` で環境変数に応じて `CONCURRENTLY` を付け外しする。
- 無条件に `transaction = false` にすると、既定の `'all'` では TypeORM が `ForbiddenTransactionModeOverrideError` を投げ、その migration を含む未適用の migration が 1 つも実行されない。
- `CREATE INDEX CONCURRENTLY` が途中で失敗すると、無効なインデックス (`pg_index.indisvalid` が `false`) が残る。再実行で作り直せるよう、上記の migration は `indisvalid` を確かめ、無効なら `DROP INDEX` してから作り直している。トランザクションの外で実行されるので、失敗の前に実行した文は戻らない。`up()` は、途中まで実行された状態からもう一度実行しても通るように書く (`IF EXISTS` / `IF NOT EXISTS` など)。
