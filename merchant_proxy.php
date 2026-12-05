<?php
declare(strict_types=1);

require_once __DIR__ . '/server/merchant_feed.php';

header('Content-Type: text/html; charset=UTF-8');
header('Cache-Control: public, max-age=120');

try {
    echo Rocom\Merchant\merchantHtml();
} catch (RuntimeException $error) {
    http_response_code(502);
    echo '<!doctype html><meta charset="utf-8"><title>merchant proxy error</title>远行商人数据获取失败';
}
