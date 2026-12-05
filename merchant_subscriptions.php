<?php
declare(strict_types=1);

use Rocom\Merchant\ReminderApiError;
use function Rocom\Merchant\{activateReminder, cancelReminder, catalog, currentReminders, login, prepareReminders, productRow, reminderConfig, reminderDatabase, sessionOpenid};

require_once __DIR__ . '/server/merchant_reminders.php';

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store');

try {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        header('Allow: POST');
        throw new ReminderApiError('只支持 POST 请求', 405);
    }
    $raw = file_get_contents('php://input', false, null, 0, 16385);
    $input = is_string($raw) && strlen($raw) <= 16384 ? json_decode($raw, true) : null;
    if (!is_array($input)) {
        throw new ReminderApiError('请求体必须是 JSON', 400);
    }
    $config = reminderConfig();
    $db = reminderDatabase($config);
    $action = $input['action'] ?? '';

    if ($action === 'catalog') {
        $products = catalog($db);
        $output = ['templateId' => $config['templateId'], 'products' => array_map('Rocom\Merchant\productRow', array_keys($products), $products)];
    } elseif ($action === 'login') {
        $output = login($db, $config, $input['code'] ?? null);
    } else {
        $openid = sessionOpenid($db, $_SERVER['HTTP_X_ROCOM_SESSION'] ?? '');
        $output = match ($action) {
            'prepare' => ['drafts' => prepareReminders($db, $config, $openid, $input['products'] ?? null)],
            'activate', 'cancel', 'list' => [],
            default => throw new ReminderApiError('接口不存在', 404),
        };
        if ($action === 'activate') {
            $output['state'] = activateReminder($db, $config, $openid, $input['ticket'] ?? null);
        } elseif ($action === 'cancel') {
            cancelReminder($db, $openid, $input['ticket'] ?? null);
        }
        $output['subscriptions'] = currentReminders($db, $openid);
    }
    echo json_encode($output, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
} catch (ReminderApiError $error) {
    http_response_code($error->getCode());
    echo json_encode(['detail' => $error->getMessage()], JSON_UNESCAPED_UNICODE);
} catch (Throwable $error) {
    http_response_code(503);
    error_log('Merchant reminders API failed (' . get_class($error) . ')');
    echo json_encode(['detail' => '远行商人提醒暂时无法使用'], JSON_UNESCAPED_UNICODE);
}
