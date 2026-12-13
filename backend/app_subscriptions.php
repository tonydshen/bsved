<?php
/**
 * app_subscriptions.php - admin command line for app subscriptions (run on the server).
 *
 *   php app_subscriptions.php list [email]
 *   php app_subscriptions.php set <email> <app_id> <Active|Unsubscribed|Suspended> [note]
 *
 * app_id is 1001 (Blue Sky Post), 1002 (Blue Sky Video Editor mobile), 1003 (bsved desktop).
 * Changing a status is one row; nothing is ever deleted, so the history stays. The apps check this
 * table when they are opened (see apps_and_subscriptions.sql).
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$cfg = getenv('BSVED_DB_CONFIG') ?: '/var/www/html/includes/bluesky_db.php';
$c = include $cfg;
$pdo = new PDO(
    "mysql:host={$c['host']};dbname={$c['dbname']};charset=utf8mb4",
    $c['user'], $c['pass'],
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
);

function usage(): never
{
    fwrite(STDERR, "usage:\n  php app_subscriptions.php list [email]\n  php app_subscriptions.php set <email> <app_id> <Active|Unsubscribed|Suspended> [note]\n");
    exit(2);
}

$cmd = $argv[1] ?? '';

if ($cmd === 'list') {
    $email = $argv[2] ?? null;
    $sql = "SELECT c.id AS customer, c.email, s.app_id, COALESCE(a.app_name, '?') AS app, s.status,
                   s.subscribed_at, s.unsubscribed_at, s.suspended_at, s.last_opened_at, s.notes
            FROM app_subscriptions s JOIN customers c ON c.id = s.customer_id LEFT JOIN apps a ON a.app_id = s.app_id"
         . ($email !== null ? ' WHERE c.email = ?' : '') . ' ORDER BY c.email, s.app_id LIMIT 500';
    $st = $pdo->prepare($sql);
    $st->execute($email !== null ? [$email] : []);
    $rows = $st->fetchAll();
    if (!$rows) {
        echo "No subscriptions found.\n";
        exit;
    }
    foreach ($rows as $r) {
        echo implode(' | ', [$r['email'], $r['app_id'] . ' ' . $r['app'], $r['status'], 'since ' . $r['subscribed_at'],
            'last opened ' . ($r['last_opened_at'] ?? 'never'), $r['notes'] ?? '']), "\n";
    }
    exit;
}

if ($cmd === 'set') {
    [$email, $appId, $status] = [$argv[2] ?? '', (int) ($argv[3] ?? 0), $argv[4] ?? ''];
    $note = $argv[5] ?? null;
    if ($email === '' || $appId < 1 || !in_array($status, ['Active', 'Unsubscribed', 'Suspended'], true)) {
        usage();
    }
    $st = $pdo->prepare('SELECT id FROM customers WHERE email = ? AND app_code = ? LIMIT 1');
    $st->execute([$email, $appId]);
    $id = $st->fetchColumn();
    if ($id === false) {
        fwrite(STDERR, "No customer $email is registered for app $appId.\n");
        exit(1);
    }
    // Moving to a status sets its date and clears the other one; Active clears both (re-subscribing).
    $pdo->prepare(
        "INSERT INTO app_subscriptions (customer_id, app_id, status, subscribed_at, unsubscribed_at, suspended_at, status_changed_at, notes)
         VALUES (:c, :a, :s, NOW(), IF(:s1 = 'Unsubscribed', NOW(), NULL), IF(:s2 = 'Suspended', NOW(), NULL), NOW(), :n)
         ON DUPLICATE KEY UPDATE status = VALUES(status), status_changed_at = NOW(),
           unsubscribed_at = IF(VALUES(status) = 'Unsubscribed', NOW(), NULL),
           suspended_at    = IF(VALUES(status) = 'Suspended', NOW(), NULL),
           notes = COALESCE(VALUES(notes), notes)"
    )->execute([':c' => $id, ':a' => $appId, ':s' => $status, ':s1' => $status, ':s2' => $status, ':n' => $note]);
    echo "$email, app $appId: now $status.\n";
    exit;
}

usage();
