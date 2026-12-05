<?php
declare(strict_types=1);

namespace Rocom\Merchant;

use DOMDocument;
use DOMXPath;
use RuntimeException;

const FEED_URL = 'https://www.onebiji.com/hykb_tools/comm/lkwgmerchant/preview.php?id=1&immgj=0';
const FEED_CACHE_SECONDS = 180;

function merchantHtml(bool $fresh = false): string
{
    $cache = sys_get_temp_dir() . '/rocom_merchant_' . md5(FEED_URL) . '.html';
    if (!$fresh && is_file($cache) && time() - filemtime($cache) < FEED_CACHE_SECONDS) {
        $cached = @file_get_contents($cache);
        if (is_string($cached) && trim($cached) !== '') {
            return $cached;
        }
    }

    $headers = [
        'User-Agent: Mozilla/5.0 (ROCOM Tools Merchant Proxy)',
        'Accept: text/html,application/xhtml+xml',
        'Accept-Language: zh-CN,zh;q=0.9',
    ];
    if ($fresh) {
        $headers[] = 'Cache-Control: no-cache';
    }

    $context = stream_context_create([
        'http' => ['timeout' => 8, 'max_redirects' => 3, 'header' => implode("\r\n", $headers)],
        'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
    ]);
    $html = @file_get_contents(FEED_URL, false, $context);
    if (!is_string($html) || trim($html) === '') {
        throw new RuntimeException('远行商人数据获取失败');
    }
    if ($fresh) {
        return $html;
    }

    $temporary = @tempnam(dirname($cache), 'rocom_merchant_');
    if ($temporary !== false) {
        if (@file_put_contents($temporary, $html) === false || !@chmod($temporary, 0644) || !@rename($temporary, $cache)) {
            @unlink($temporary);
        }
    }
    return $html;
}

function productId(string $name): string
{
    return hash('sha256', $name);
}

function productAsset(string $name): string
{
    if (strpbrk($name, '/\\') !== false) {
        return '';
    }
    $relative = "web_images/shop/{$name}.png";
    return is_file(dirname(__DIR__) . '/' . $relative) ? $relative : '';
}

function merchantPrice(string $text): ?string
{
    $text = preg_replace('/^价格[:：]\s*|[\s,，]/u', '', trim($text));
    if (!preg_match('/^(\d+(?:\.\d{1,2})?)([wW万]?)$/u', $text ?? '', $parts)) {
        return null;
    }
    $value = (float)$parts[1] * ($parts[2] === '' ? 1 : 10000);
    if ($value >= 10000000000) {
        return null;
    }
    return rtrim(rtrim(number_format($value, 2, '.', ''), '0'), '.');
}

function parseMerchantFeed(string $html): array
{
    if (!preg_match('/\bvar\s+index\s*=\s*([0-4])\b/', $html, $match)) {
        throw new RuntimeException('货单缺少当前时段');
    }
    $period = (int)$match[1];
    $document = new DOMDocument();
    $document->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
    $xpath = new DOMXPath($document);
    $list = $xpath->query('//ul[contains(concat(" ", normalize-space(@class), " "), " shop-list ")]');
    if ($list === false || $list->length !== 1) {
        throw new RuntimeException('货单格式有误');
    }

    $products = [];
    $stock = [];
    foreach ($xpath->query('./li', $list->item(0)) as $row) {
        $name = trim($xpath->evaluate('string(.//*[contains(concat(" ", normalize-space(@class), " "), " shop_name ")])', $row));
        if ($name === '') {
            continue;
        }
        $id = productId($name);
        $products[$id] = $name;
        $classes = preg_split('/\s+/', $row->getAttribute('class'), -1, PREG_SPLIT_NO_EMPTY);
        if ($period === 0 || !in_array('show_' . $period, $classes, true)) {
            continue;
        }
        $price = $xpath->evaluate('string(.//*[contains(concat(" ", normalize-space(@class), " "), " shop_price ")])', $row);
        preg_match('/限购\s*[:：]?\s*(\d+)/u', $row->textContent, $limit);
        $stock[$id] = ['name' => $name, 'price' => merchantPrice($price), 'limit' => $limit[1] ?? null];
    }
    return ['period' => $period, 'products' => $products, 'stock' => $stock];
}
