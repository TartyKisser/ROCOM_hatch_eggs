<?php
declare(strict_types=1);

use Rocom\Feedback\RequestError;
use function Rocom\Feedback\{configuration, deliver, limitAttempts, submission};

require_once __DIR__ . '/server/feedback.php';

ini_set('display_errors', '0');
http_response_code(503);
header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store');

// Keep WordPress startup output and mail diagnostics out of the public response.
$feedbackBuffer = ob_get_level();
ob_start(static fn(string $output): string => '');
$feedbackStatus = 503;
$feedbackStage = 'input';
try {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        header('Allow: POST');
        throw new RequestError('method', 405);
    }
    $feedback = submission($_SERVER['CONTENT_TYPE'] ?? '', file_get_contents('php://input', false, null, 0, 16385));
    $feedbackStage = 'configuration';
    $feedbackConfig = configuration();
    $feedbackStage = 'rate limit';
    limitAttempts($feedbackConfig['dataDir'], $_SERVER['REMOTE_ADDR'] ?? '');

    // Bootstrap at global scope. Only the validated form is passed to the mailer.
    $feedbackStage = 'WordPress';
    $_GET = $_POST = $_REQUEST = $_COOKIE = $_FILES = [];
    define('WP_USE_THEMES', false);
    define('DISABLE_WP_CRON', true);
    define('WP_DEBUG_DISPLAY', false);
    require $feedbackConfig['wordpressDir'] . '/wp-load.php';
    $feedbackStage = 'SMTP';
    deliver($feedbackConfig['recipient'], $feedback);
    $feedbackStatus = 200;
} catch (RequestError $error) {
    $feedbackStatus = $error->getCode();
} catch (Throwable $error) {
    error_log('Feedback unavailable at ' . $feedbackStage . ' (' . get_class($error) . ')');
}

while (ob_get_level() > $feedbackBuffer && ob_end_clean()) {
    // Discard any nested output buffers opened by plugins.
}
header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store');
http_response_code($feedbackStatus);
echo json_encode(['ok' => $feedbackStatus === 200]);
