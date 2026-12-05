<?php
declare(strict_types=1);

namespace Rocom\Merchant;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use RuntimeException;
use Throwable;

require_once __DIR__ . '/merchant_reminders.php';

const REMINDER_DELAY_SECONDS = 54 * 60;

function merchantRound(DateTimeImmutable $now): ?array
{
    $local = $now->setTimezone(new DateTimeZone('Asia/Shanghai'));
    $hour = (int)$local->format('G');
    if ($hour < 8) {
        return null;
    }
    $startHour = intdiv($hour, 4) * 4;
    $start = $local->setTime($startHour, 0);
    return ['period' => intdiv($startHour - 8, 4) + 1, 'start' => $start, 'end' => $start->modify('+4 hours')];
}

function roundStock(PDO $db, array $round, callable $loadFeed, int $now): array
{
    $start = $round['start']->getTimestamp();
    $sendAt = $start + REMINDER_DELAY_SECONDS;
    $minimumCapturedAt = $now >= $sendAt ? $sendAt : $start;
    $cached = query($db, 'SELECT rounds.stock FROM rounds JOIN round_stock_captures USING (starts_at)
        WHERE starts_at = ? AND captured_at >= ?', [$start, $minimumCapturedAt])->fetchColumn();
    if ($cached !== false) {
        return json_decode($cached, true, 512, JSON_THROW_ON_ERROR);
    }

    $feed = parseMerchantFeed($loadFeed());
    if ($feed['period'] !== $round['period'] || !$feed['stock']) {
        throw new RuntimeException('新时段货单尚未就绪');
    }
    $db->beginTransaction();
    try {
        $upsert = $db->prepare('INSERT OR IGNORE INTO products VALUES (?, ?)');
        foreach ($feed['products'] as $id => $name) {
            $upsert->execute([$id, $name]);
        }
        query($db, 'REPLACE INTO rounds (starts_at, stock) VALUES (?, ?)',
            [$start, json_encode($feed['stock'], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
        query($db, 'REPLACE INTO round_stock_captures (starts_at, captured_at) VALUES (?, ?)', [$start, $now]);
        $oldest = $start - 7 * 86400;
        query($db, 'DELETE FROM rounds WHERE starts_at < ?', [$oldest]);
        query($db, 'DELETE FROM round_stock_captures WHERE starts_at < ?', [$oldest]);
        $db->commit();
    } catch (Throwable $error) {
        $db->rollBack();
        throw $error;
    }
    return $feed['stock'];
}

function notification(array $config, array $row, array $round, array $product): ?array
{
    preg_match('/^.{1,20}/us', $product['name'], $name);
    $values = [
        'name' => $name[0] ?? null,
        'quantity' => $product['limit'],
        'price' => $product['price'],
        'start' => $round['start']->format('Y年n月j日 H:i'),
        'end' => $round['end']->format('Y年n月j日 H:i'),
    ];
    $data = [];
    foreach ($config['fields'] as $key => $field) {
        if ($values[$key] === null) {
            return null;
        }
        $data[$field] = ['value' => $values[$key]];
    }
    return [
        'touser' => $row['openid'],
        'template_id' => $row['template_id'],
        'page' => 'pages/home/index',
        'miniprogram_state' => $config['messageState'],
        'lang' => 'zh_CN',
        'data' => $data,
    ];
}

function dueReminders(PDO $db, array $config, array $round, array $stock, int $now): array
{
    $sendAt = $round['start']->getTimestamp() + REMINDER_DELAY_SECONDS;
    $ids = array_keys($stock);
    if ($now < $sendAt || !$ids) {
        return [];
    }
    $placeholders = implode(',', array_fill(0, count($ids), '?'));
    return query($db, "SELECT id, openid, product_id, template_id FROM subscriptions
        WHERE state = 'pending' AND template_id = ? AND activated_at <= ? AND retry_at <= ?
        AND product_id IN ($placeholders) ORDER BY activated_at, id LIMIT 60",
        [$config['templateId'], $sendAt, $now, ...$ids])->fetchAll();
}

function deliveryState(PDO $db, string $id, string $state, int $retryAt, int $now): void
{
    query($db, "UPDATE subscriptions SET state = ?, retry_at = ?, updated_at = ? WHERE id = ? AND state = 'sending'",
        [$state, $retryAt, $now, $id]);
}

function dispatchDue(PDO $db, array $config, array $round, array $stock, array $due, callable $send, ?callable $clock = null): int
{
    $clock ??= 'time';
    $end = $round['end']->getTimestamp();
    $sent = 0;
    $deadline = microtime(true) + 45;
    foreach ($due as $row) {
        $now = $clock();
        if ($now >= $end || microtime(true) >= $deadline) {
            break;
        }
        $id = $row['id'];
        $message = notification($config, $row, $round, $stock[$row['product_id']]);
        if ($message === null) {
            query($db, "UPDATE subscriptions SET retry_at = ? WHERE id = ? AND state = 'pending'", [$end, $id]);
            error_log('Merchant reminder skipped because a template field is absent from the stock data');
            continue;
        }
        $claimed = query($db, "UPDATE subscriptions SET state = 'sending', updated_at = ? WHERE id = ? AND state = 'pending'", [$now, $id]);
        if (!$claimed->rowCount()) {
            continue;
        }
        try {
            $code = $send($message);
        } catch (Throwable $error) {
            // Delivery may have succeeded when its HTTP response was lost.
            deliveryState($db, $id, 'uncertain', 0, $clock());
            error_log('Merchant reminder delivery result could not be confirmed');
            break;
        }
        $now = $clock();
        if ($code === 0) {
            deliveryState($db, $id, 'sent', 0, $now);
            $sent++;
        } elseif ($code === 43101) {
            deliveryState($db, $id, 'reauthorize', 0, $now);
        } elseif (in_array($code, [40001, 40014, 42001], true)) {
            query($db, 'DELETE FROM wechat_tokens WHERE appid = ?', [$config['appId']]);
            deliveryState($db, $id, 'pending', $now + 60, $now);
            error_log('Merchant reminder needs a fresh WeChat token (' . $code . ')');
            break;
        } else {
            $retry = in_array($code, [-1, 43108], true) ? $now + 60 : $end;
            deliveryState($db, $id, 'pending', $retry, $now);
            error_log('Merchant reminder rejected by WeChat (' . $code . ')');
        }
    }
    return $sent;
}

function runMerchantReminders(): void
{
    $round = merchantRound(new DateTimeImmutable());
    if ($round === null) {
        return;
    }
    $config = reminderConfig();
    $lock = fopen($config['dataDir'] . '/dispatch.lock', 'c');
    if ($lock === false) {
        throw new RuntimeException('无法创建提醒任务锁');
    }
    try {
        if (!flock($lock, LOCK_EX | LOCK_NB)) {
            return;
        }
        $db = reminderDatabase($config);
        $now = time();
        query($db, "UPDATE subscriptions SET state = 'uncertain', updated_at = ? WHERE state = 'sending'", [$now]);
        query($db, "UPDATE subscriptions SET state = 'reauthorize', updated_at = ? WHERE state = 'pending' AND template_id <> ?",
            [$now, $config['templateId']]);
        query($db, 'DELETE FROM sessions WHERE expires_at <= ?', [$now]);
        query($db, "DELETE FROM subscriptions WHERE (state = 'draft' AND updated_at < ?) OR (state IN ('sent','cancelled') AND updated_at < ?)",
            [$now - 86400, $now - 7 * 86400]);
        $stock = roundStock($db, $round, static fn(): string => merchantHtml(true), $now);
        $due = dueReminders($db, $config, $round, $stock, $now);
        if (!$due) {
            return;
        }
        $token = accessToken($db, $config);
        $sent = dispatchDue($db, $config, $round, $stock, $due, static function (array $message) use ($token): int {
            $result = wechatRequest('/cgi-bin/message/subscribe/send?' . http_build_query(['access_token' => $token]), $message);
            if (!is_int($result['errcode'] ?? null)) {
                throw new RuntimeException('微信未返回提醒发送结果');
            }
            return $result['errcode'];
        });
        if ($sent > 0) {
            echo 'Sent ' . $sent . ' merchant reminders' . PHP_EOL;
        }
    } finally {
        fclose($lock);
    }
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    if (PHP_SAPI !== 'cli') {
        http_response_code(404);
        exit;
    }
    try {
        runMerchantReminders();
    } catch (Throwable $error) {
        fwrite(STDERR, 'Merchant reminders: ' . $error->getMessage() . PHP_EOL);
        exit(1);
    }
}
