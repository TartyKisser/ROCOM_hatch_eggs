<?php
declare(strict_types=1);

namespace Rocom\Feedback;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use RuntimeException;

final class RequestError extends RuntimeException
{
}

function submission(string $contentType, string $raw): array
{
    if (strtolower(trim(explode(';', $contentType, 2)[0])) !== 'application/json') {
        throw new RequestError('content type', 415);
    }
    if (strlen($raw) > 16384) {
        throw new RequestError('payload', 413);
    }
    $input = json_decode($raw, true, 4);
    $sources = ['website' => '网站', 'miniprogram' => '微信小程序'];
    if (!is_array($input) || count($input) !== 3
        || !is_string($input['source'] ?? null) || !isset($sources[$input['source']])
        || !in_array($input['type'] ?? null, ['改进建议', '问题反馈', '想要功能'], true)
        || !is_string($input['message'] ?? null)) {
        throw new RequestError('fields', 400);
    }
    $message = trim(str_replace(["\r\n", "\r"], "\n", $input['message']));
    if (!preg_match('/\A.{1,1600}\z/us', $message) || !preg_match('/[^\s\p{C}]/u', $message)
        || preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/', $message)) {
        throw new RequestError('message', 400);
    }
    return ['source' => $sources[$input['source']], 'type' => $input['type'], 'message' => $message];
}

function configuration(): array
{
    $path = getenv('ROCOM_FEEDBACK_CONFIG') ?: '/etc/rocom/feedback.json';
    $config = json_decode((string) @file_get_contents($path), true);
    $dataDir = realpath($config['dataDir'] ?? '/var/lib/rocom-feedback');
    if (!is_string($config['recipient'] ?? null) || !filter_var($config['recipient'], FILTER_VALIDATE_EMAIL)
        || !is_string($config['wordpressDir'] ?? null) || !is_readable($config['wordpressDir'] . '/wp-load.php')
        || !$dataDir || !is_dir($dataDir) || !is_writable($dataDir)
        || str_starts_with($dataDir . '/', dirname(__DIR__) . '/')) {
        throw new RuntimeException('Invalid feedback configuration');
    }
    $config['dataDir'] = $dataDir;
    return $config;
}

function limitAttempts(string $dataDir, string $address): void
{
    // Reserve a slot atomically before loading WordPress. Never store feedback text or raw IPs.
    $db = new PDO('sqlite:' . $dataDir . '/limits.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 2,
    ]);
    $db->exec('CREATE TABLE IF NOT EXISTS attempts (client TEXT NOT NULL, created INTEGER NOT NULL)');
    $db->exec('BEGIN IMMEDIATE');
    $db->prepare('DELETE FROM attempts WHERE created <= ?')->execute([time() - 600]);
    $client = hash('sha256', $address);
    $insert = $db->prepare('INSERT INTO attempts (client, created)
        SELECT ?, ? WHERE (SELECT COUNT(*) FROM attempts WHERE client = ?) < 5
        AND (SELECT COUNT(*) FROM attempts) < 100');
    $insert->execute([$client, time(), $client]);
    $allowed = $insert->rowCount() === 1;
    $db->exec('COMMIT');
    if (!$allowed) {
        throw new RequestError('rate limit', 429);
    }
}

function deliver(string $recipient, array $feedback): void
{
    if (!function_exists('wp_mail_smtp') || (get_option('wp_mail_smtp')['mail']['mailer'] ?? '') !== 'smtp') {
        throw new RuntimeException('SMTP plugin unavailable');
    }
    // Refuse silent fallback to the host's unconfigured local mail queue.
    $ready = false;
    $checkTransport = static function ($mailer) use (&$ready, $recipient): void {
        if ($mailer->Mailer !== 'smtp' || !in_array($mailer->SMTPSecure, ['ssl', 'tls'], true)
            || !$mailer->SMTPAuth || array_column($mailer->getToAddresses(), 0) !== [$recipient]
            || $mailer->getCcAddresses() || $mailer->getBccAddresses()) {
            throw new RuntimeException('Unexpected mail transport or recipient');
        }
        $mailer->Timeout = 8;
        $ready = true;
    };

    $source = $feedback['source'];
    $type = $feedback['type'];
    $time = (new DateTimeImmutable('now', new DateTimeZone('Asia/Shanghai')))->format('Y-m-d H:i:s');
    $subject = "【洛克王国世界工具站】{$source} · {$type}";
    $body = "反馈来源：{$source}\n反馈类型：{$type}\n提交时间：{$time}（北京时间）\n\n反馈内容：\n" . $feedback['message'];
    add_action('phpmailer_init', $checkTransport, PHP_INT_MAX);
    try {
        if (!wp_mail($recipient, $subject, $body, ['Content-Type: text/plain; charset=UTF-8']) || !$ready) {
            throw new RuntimeException('Feedback send failed');
        }
    } finally {
        remove_action('phpmailer_init', $checkTransport, PHP_INT_MAX);
    }
}
