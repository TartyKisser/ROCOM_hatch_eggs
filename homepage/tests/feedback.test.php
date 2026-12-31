<?php
declare(strict_types=1);

use Rocom\Feedback\RequestError;
use function Rocom\Feedback\{deliver, limitAttempts, submission};

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__, 2) . '/server/feedback.php';

// Stand-ins for WordPress and WP Mail SMTP. This test cannot send mail.
function wp_mail_smtp(): void {}
function get_option($key): array { return ['mail' => ['mailer' => 'smtp']]; }
function add_action($name, $fn, $priority): void { $GLOBALS['hooks'][$name] = $fn; }
function remove_action($name, $fn, $priority): void { unset($GLOBALS['hooks'][$name]); }
function wp_mail($to, $subject, $body, $headers): bool
{
    $mailer = new class {
        public string $Mailer = 'smtp';
        public string $SMTPSecure = 'ssl';
        public bool $SMTPAuth = true;
        public int $Timeout = 0;
        public function getToAddresses(): array { return [['inbox@example.invalid', '']]; }
        public function getCcAddresses(): array { return []; }
        public function getBccAddresses(): array { return []; }
    };
    $GLOBALS['hooks']['phpmailer_init']($mailer);
    $GLOBALS['captured'] = compact('to', 'subject', 'body', 'headers');
    return $GLOBALS['accepted'];
}

function check(bool $ok): void
{
    if (!$ok) {
        throw new LogicException('Check failed at line ' . debug_backtrace(DEBUG_BACKTRACE_IGNORE_ARGS, 1)[0]['line']);
    }
}

function expectStatus(int $code, callable $callback): void
{
    try {
        $callback();
    } catch (RequestError $error) {
        check($error->getCode() === $code);
        return;
    }
    throw new LogicException("Expected HTTP $code");
}

$accepted = true;
$form = ['source' => 'website', 'type' => '想要功能', 'message' => "收藏精灵🥚\nBcc: ignored@example.invalid"];
$parse = static fn(array $input) => submission('application/json; charset=utf-8', json_encode($input));
foreach (['website' => '网站', 'miniprogram' => '微信小程序'] as $source => $label) {
    $feedback = $parse(['source' => $source] + $form);
    deliver('inbox@example.invalid', $feedback);
    check($captured['to'] === 'inbox@example.invalid');
    check(str_contains($captured['subject'], $label) && !str_contains($captured['subject'], 'Bcc:'));
    check(str_contains($captured['body'], "反馈来源：$label\n反馈类型：想要功能"));
    check(str_ends_with($captured['body'], $form['message']));
    check($captured['headers'] === ['Content-Type: text/plain; charset=UTF-8']);
    check(!$hooks);
}
$accepted = false;
try {
    deliver('inbox@example.invalid', $feedback);
    throw new LogicException('SMTP failure treated as success');
} catch (RuntimeException $e) {
    check(!$hooks);
}
foreach ([['message' => " \n "], ['message' => str_repeat('字', 1601)], ['source' => 'unknown'],
          ['type' => "问题反馈\nCc: injected"], ['to' => 'other@example.invalid']] as $bad) {
    expectStatus(400, fn() => $parse($bad + $form));
}
expectStatus(415, fn() => submission('text/plain', '{}'));
expectStatus(413, fn() => submission('application/json', str_repeat(' ', 16385)));

$dir = sys_get_temp_dir() . '/rocom-feedback-' . bin2hex(random_bytes(8));
mkdir($dir, 0700);
try {
    for ($i = 0; $i < 5; $i++) {
        limitAttempts($dir, '192.0.2.1');
    }
    expectStatus(429, fn() => limitAttempts($dir, '192.0.2.1'));
    limitAttempts($dir, '192.0.2.2');
} finally {
    if (is_file($dir . '/limits.sqlite')) {
        unlink($dir . '/limits.sqlite');
    }
    rmdir($dir);
}
echo "Feedback checks passed\n";
