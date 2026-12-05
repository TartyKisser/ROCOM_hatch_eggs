<?php
declare(strict_types=1);

namespace Rocom\Merchant;

use PDO;
use PDOStatement;
use RuntimeException;
use Throwable;

require_once __DIR__ . '/merchant_feed.php';

const DEFAULT_APP_ID = 'wx5d7d30d8404ec172';
const DEFAULT_TEMPLATE_ID = 'kK1GQ6UjEh9TVObW6cls7zWgekr2LkWEXcxTX1Ca_o8';
const DEFAULT_FIELDS = ['name' => 'thing1', 'quantity' => 'number4', 'price' => 'amount2', 'start' => 'time5', 'end' => 'time9'];
const ACTIVE_STATES = "'pending','sending','reauthorize','uncertain'";
const SESSION_SECONDS = 7 * 86400;

class ReminderApiError extends RuntimeException
{
}

function reminderConfig(): array
{
    $file = getenv('ROCOM_MERCHANT_CONFIG') ?: '/etc/rocom/merchant-reminders.json';
    $raw = @file_get_contents($file);
    $config = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($config) || !is_string($config['appSecret'] ?? null) || trim($config['appSecret']) === '') {
        throw new RuntimeException('缺少远行商人提醒配置或小程序 AppSecret');
    }
    $config += [
        'appId' => DEFAULT_APP_ID,
        'templateId' => DEFAULT_TEMPLATE_ID,
        'fields' => DEFAULT_FIELDS,
        'messageState' => 'formal',
        'dataDir' => '/var/lib/rocom-merchant-reminders',
    ];
    $types = ['name' => 'thing', 'quantity' => 'number', 'price' => 'amount', 'start' => 'time', 'end' => 'time'];
    if (!is_array($config['fields']) || !isset($config['fields']['name'], $config['fields']['start'], $config['fields']['end'])) {
        throw new RuntimeException('消息模板需要商品名称、上架时间和下架时间字段');
    }
    foreach ($config['fields'] as $key => $field) {
        if (!isset($types[$key]) || !is_string($field) || !preg_match('/^' . $types[$key] . '\d+$/D', $field)) {
            throw new RuntimeException('消息模板字段配置有误');
        }
    }
    if (!is_string($config['appId']) || !preg_match('/^wx[a-f0-9]{16}$/D', $config['appId'])
        || !is_string($config['templateId']) || !preg_match('/^[\w-]{43}$/D', $config['templateId'])
        || !in_array($config['messageState'], ['developer', 'trial', 'formal'], true)) {
        throw new RuntimeException('小程序 AppID、模板 ID 或消息跳转版本配置有误');
    }
    $directory = is_string($config['dataDir']) ? realpath($config['dataDir']) : false;
    if ($directory === false || !is_dir($directory) || !is_writable($directory)
        || str_starts_with($directory . '/', dirname(__DIR__) . '/')) {
        throw new RuntimeException('请在站点目录外创建可写的提醒数据目录');
    }
    $config['dataDir'] = $directory;
    return $config;
}

function reminderDatabase(array $config): PDO
{
    $db = new PDO('sqlite:' . $config['dataDir'] . '/reminders.sqlite3', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $db->exec('PRAGMA busy_timeout = 4000');
    $version = (int)$db->query('PRAGMA user_version')->fetchColumn();
    if ($version === 0) {
        $db->exec('PRAGMA journal_mode = WAL');
        $db->exec(<<<'SQL'
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS products (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            openid TEXT NOT NULL,
            expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS subscriptions (
            id TEXT PRIMARY KEY,
            openid TEXT NOT NULL,
            product_id TEXT NOT NULL,
            product_name TEXT NOT NULL,
            template_id TEXT NOT NULL,
            state TEXT NOT NULL CHECK(state IN ('draft','pending','sending','sent','cancelled','reauthorize','uncertain')),
            activated_at INTEGER,
            updated_at INTEGER NOT NULL,
            retry_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE UNIQUE INDEX IF NOT EXISTS one_open_subscription
            ON subscriptions(openid, product_id)
            WHERE state IN ('draft','pending','sending','reauthorize','uncertain');
        CREATE INDEX IF NOT EXISTS due_subscriptions ON subscriptions(state, product_id, retry_at, activated_at);
        CREATE TABLE IF NOT EXISTS rounds (
            starts_at INTEGER PRIMARY KEY,
            stock TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS wechat_tokens (
            appid TEXT PRIMARY KEY,
            access_token TEXT NOT NULL,
            expires_at INTEGER NOT NULL
        );
        PRAGMA user_version = 1;
        COMMIT;
        SQL);
    }
    if ($version < 2) {
        $db->exec(<<<'SQL'
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS round_stock_captures (
            starts_at INTEGER PRIMARY KEY,
            captured_at INTEGER NOT NULL
        );
        PRAGMA user_version = 2;
        COMMIT;
        SQL);
    }
    return $db;
}

function query(PDO $db, string $sql, array $parameters = []): PDOStatement
{
    $statement = $db->prepare($sql);
    $statement->execute($parameters);
    return $statement;
}

function catalog(PDO $db): array
{
    $products = [];
    foreach (glob(dirname(__DIR__) . '/web_images/shop/*.png') ?: [] as $image) {
        $name = pathinfo($image, PATHINFO_FILENAME);
        $products[productId($name)] = $name;
    }
    foreach ($db->query('SELECT id, name FROM products') as $product) {
        $products[$product['id']] = $product['name'];
    }
    asort($products, SORT_STRING);
    return $products;
}

function productRow(string $id, string $name): array
{
    return ['id' => $id, 'name' => $name, 'icon' => productAsset($name)];
}

function wechatRequest(string $path, ?array $body = null): array
{
    $headers = ['Accept: application/json'];
    if ($body !== null) {
        $headers[] = 'Content-Type: application/json';
    }
    $context = stream_context_create([
        'http' => [
            'method' => $body === null ? 'GET' : 'POST',
            'content' => $body === null ? '' : json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
            'timeout' => 8,
            'follow_location' => 0,
            'ignore_errors' => true,
            'header' => implode("\r\n", $headers),
        ],
        'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
    ]);
    $response = @file_get_contents('https://api.weixin.qq.com' . $path, false, $context);
    $data = is_string($response) ? json_decode($response, true) : null;
    if (!is_array($data)) {
        throw new RuntimeException('微信接口未返回有效响应');
    }
    return $data;
}

function login(PDO $db, array $config, mixed $code): array
{
    if (!is_string($code) || !preg_match('/^[\w-]{1,128}$/D', $code)) {
        throw new ReminderApiError('微信登录凭证有误，请重试', 400);
    }
    $result = wechatRequest('/sns/jscode2session?' . http_build_query([
        'appid' => $config['appId'], 'secret' => $config['appSecret'], 'js_code' => $code, 'grant_type' => 'authorization_code',
    ]));
    $openid = $result['openid'] ?? '';
    if (!is_string($openid) || !preg_match('/^[\w-]{1,128}$/D', $openid)) {
        throw new ReminderApiError('暂时无法登录微信，请稍后重试', 502);
    }
    $token = bin2hex(random_bytes(24));
    $expiresAt = time() + SESSION_SECONDS;
    query($db, 'INSERT INTO sessions VALUES (?, ?, ?)', [hash('sha256', $token), $openid, $expiresAt]);
    return ['token' => $token, 'expiresAt' => $expiresAt];
}

function sessionOpenid(PDO $db, string $token): string
{
    if (!preg_match('/^[a-f0-9]{48}$/D', $token)) {
        throw new ReminderApiError('请先登录微信', 401);
    }
    $openid = query($db, 'SELECT openid FROM sessions WHERE token_hash = ? AND expires_at > ?', [hash('sha256', $token), time()])->fetchColumn();
    if ($openid === false) {
        throw new ReminderApiError('微信登录已过期，请重试', 401);
    }
    return $openid;
}

function validId(mixed $id, int $length): bool
{
    return is_string($id) && strlen($id) === $length && preg_match('/^[a-f0-9]+$/D', $id) === 1;
}

function prepareReminders(PDO $db, array $config, string $openid, mixed $selection): array
{
    if (!is_array($selection) || !$selection || count($selection) > 120) {
        throw new ReminderApiError('请选择要订阅的商品', 400);
    }
    $products = catalog($db);
    foreach ($selection as $id) {
        if (!validId($id, 64) || !isset($products[$id])) {
            throw new ReminderApiError('商品目录已更新，请刷新后再试', 400);
        }
    }

    $drafts = [];
    $now = time();
    $db->beginTransaction();
    try {
        foreach (array_unique($selection) as $id) {
            query($db, "UPDATE subscriptions SET state = 'cancelled', updated_at = ?
                WHERE openid = ? AND product_id = ? AND state = 'draft' AND template_id <> ?", [$now, $openid, $id, $config['templateId']]);
            query($db, "INSERT OR IGNORE INTO subscriptions (id, openid, product_id, product_name, template_id, state, updated_at)
                VALUES (?, ?, ?, ?, ?, 'draft', ?)", [bin2hex(random_bytes(16)), $openid, $id, $products[$id], $config['templateId'], $now]);
            $ticket = query($db, "SELECT id FROM subscriptions WHERE openid = ? AND product_id = ? AND state = 'draft'", [$openid, $id])->fetchColumn();
            if ($ticket !== false) {
                $drafts[] = ['ticket' => $ticket, 'product' => productRow($id, $products[$id])];
            }
        }
        $db->commit();
    } catch (Throwable $error) {
        $db->rollBack();
        throw $error;
    }
    return $drafts;
}

function activateReminder(PDO $db, array $config, string $openid, mixed $ticket): string
{
    if (!validId($ticket, 32)) {
        throw new ReminderApiError('订阅记录有误，请重新选择', 400);
    }
    $now = time();
    query($db, "UPDATE subscriptions SET state = 'pending', activated_at = ?, updated_at = ?
        WHERE id = ? AND openid = ? AND template_id = ? AND state = 'draft'", [$now, $now, $ticket, $openid, $config['templateId']]);
    $row = query($db, 'SELECT state, activated_at FROM subscriptions WHERE id = ? AND openid = ? AND template_id = ?',
        [$ticket, $openid, $config['templateId']])->fetch();
    if (!$row || $row['activated_at'] === null || $row['state'] === 'cancelled') {
        throw new ReminderApiError('这条订阅已失效，请重新选择商品', 409);
    }
    return $row['state'];
}

function currentReminders(PDO $db, string $openid): array
{
    $rows = query($db, 'SELECT id, product_id, product_name, state FROM subscriptions
        WHERE openid = ? AND state IN (' . ACTIVE_STATES . ') ORDER BY activated_at DESC, id', [$openid]);
    return array_map(static fn(array $row): array => [
        'id' => $row['id'], 'product' => productRow($row['product_id'], $row['product_name']), 'state' => $row['state'],
    ], $rows->fetchAll());
}

function cancelReminder(PDO $db, string $openid, mixed $ticket): void
{
    if (!validId($ticket, 32)) {
        throw new ReminderApiError('订阅记录有误，请刷新', 400);
    }
    query($db, "UPDATE subscriptions SET state = 'cancelled', updated_at = ?
        WHERE id = ? AND openid = ? AND state IN ('pending','reauthorize','uncertain')", [time(), $ticket, $openid]);
    $state = query($db, 'SELECT state FROM subscriptions WHERE id = ? AND openid = ?', [$ticket, $openid])->fetchColumn();
    if ($state === 'sending') {
        throw new ReminderApiError('提醒正在发送，请稍后刷新', 409);
    }
}

function accessToken(PDO $db, array $config): string
{
    $cached = query($db, 'SELECT access_token FROM wechat_tokens WHERE appid = ? AND expires_at > ?', [$config['appId'], time() + 60])->fetchColumn();
    if ($cached !== false) {
        return $cached;
    }
    $result = wechatRequest('/cgi-bin/stable_token', [
        'grant_type' => 'client_credential',
        'appid' => $config['appId'],
        'secret' => $config['appSecret'],
        'force_refresh' => false,
    ]);
    if (!is_string($result['access_token'] ?? null) || !isset($result['expires_in'])) {
        throw new RuntimeException('微信 access_token 获取失败（' . (int)($result['errcode'] ?? -1) . '）');
    }
    query($db, 'REPLACE INTO wechat_tokens VALUES (?, ?, ?)', [$config['appId'], $result['access_token'], time() + (int)$result['expires_in']]);
    return $result['access_token'];
}
