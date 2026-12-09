<?php
/**
 * bsved_api.php - Blue Sky Video Editor (desktop) registration and sign-in API.
 *
 * POST (form fields), JSON reply {ok:true,...} or {ok:false,error:"..."}:
 *   action=register  first_name,last_name,email,phone,password  -> token
 *   action=login     email,password                             -> token
 *   action=session   token                                      -> still valid?
 *   action=logout    token
 *
 * Users live in the shared bluesky.customers table under app code 1003 (bsve is
 * 1002, Blue Sky Post 1001). Passwords are hashed (argon2id when available) in
 * bsved_credentials; the app keeps only a random session token, of which the
 * server stores just the SHA-256 (bsved_sessions). Served from
 * /var/www/html/scripts/bsved_api.php. Run `php bsved_doctor.php` after deploy.
 */
ini_set('display_errors', 0);
error_reporting(E_ALL);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

const BSVED_APP_CODE    = 1003;
define('BSVED_DB_CONFIG', getenv('BSVED_DB_CONFIG') ?: '/var/www/html/includes/bluesky_db.php');
const BSVED_SESSION_DAYS = 90;
const BSVED_MIN_PASSWORD = 8;
const BSVED_MAX_FAILS    = 8;      // failed sign-ins per email+IP ...
const BSVED_FAIL_WINDOW  = 900;    // ... within 15 minutes

function reply(array $data, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}
function fail(string $msg, int $status = 400): void { reply(['ok' => false, 'error' => $msg], $status); }

function db(): PDO
{
    static $pdo = null;
    if (!$pdo) {
        $c = include BSVED_DB_CONFIG;
        $pdo = new PDO(
            "mysql:host={$c['host']};dbname={$c['dbname']};charset=utf8mb4",
            $c['user'], $c['pass'],
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false]
        );
    }
    return $pdo;
}

/** Idempotent. Needs CREATE privilege once; otherwise run backend/bsved_tables.sql by hand. */
function ensure_tables(PDO $pdo): void
{
    // MySQL checks the CREATE privilege even when the table already exists, so only try
    // to create when a table is really missing (the web user normally can't CREATE).
    try {
        $pdo->query('SELECT 1 FROM bsved_credentials LIMIT 1');
        $pdo->query('SELECT 1 FROM bsved_sessions LIMIT 1');
        $pdo->query('SELECT 1 FROM bsved_attempts LIMIT 1');
        return;
    } catch (PDOException $e) {
        if ($e->getCode() !== '42S02') throw $e; // anything but "table doesn't exist"
    }
    $pdo->exec("CREATE TABLE IF NOT EXISTS bsved_credentials (
        customer_id INT NOT NULL PRIMARY KEY,
        password_hash VARCHAR(255) NOT NULL,
        created_at DATETIME NOT NULL,
        last_login DATETIME NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    $pdo->exec("CREATE TABLE IF NOT EXISTS bsved_sessions (
        token_hash CHAR(64) NOT NULL PRIMARY KEY,
        customer_id INT NOT NULL,
        created_at DATETIME NOT NULL,
        expires_at DATETIME NOT NULL,
        INDEX (customer_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    $pdo->exec("CREATE TABLE IF NOT EXISTS bsved_attempts (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        akey CHAR(64) NOT NULL,
        at INT NOT NULL,
        INDEX (akey, at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}

function hash_password(string $pw): string
{
    return password_hash($pw, defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT);
}

function clean(string $key, int $max): string
{
    $v = trim(preg_replace('/\s+/u', ' ', (string)($_POST[$key] ?? '')));
    return strlen($v) > $max ? '' : $v;
}

function issue_token(PDO $pdo, int $customerId): string
{
    $token = bin2hex(random_bytes(32));
    $pdo->prepare('INSERT INTO bsved_sessions (token_hash, customer_id, created_at, expires_at)
                   VALUES (?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ' . BSVED_SESSION_DAYS . ' DAY))')
        ->execute([hash('sha256', $token), $customerId]);
    return $token;
}

function attempt_key(string $email): string { return hash('sha256', strtolower($email) . '|' . ($_SERVER['REMOTE_ADDR'] ?? '')); }

function too_many_fails(PDO $pdo, string $key): bool
{
    $pdo->prepare('DELETE FROM bsved_attempts WHERE at < ?')->execute([time() - 86400]);
    $s = $pdo->prepare('SELECT COUNT(*) FROM bsved_attempts WHERE akey = ? AND at > ?');
    $s->execute([$key, time() - BSVED_FAIL_WINDOW]);
    return (int)$s->fetchColumn() >= BSVED_MAX_FAILS;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    fail('Use POST.', 405);
}
$action = (string)($_POST['action'] ?? '');

try {
    $pdo = db();
    ensure_tables($pdo);

    if ($action === 'register') {
        if (!empty($_POST['website'])) fail('Registration failed.');
        $first = clean('first_name', 50);
        $last  = clean('last_name', 50);
        $email = clean('email', 255);
        $phone = clean('phone', 30);
        $pw    = (string)($_POST['password'] ?? '');
        if ($first === '' || $last === '') fail('Please enter your first and last name.');
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Please enter a valid email address.');
        if ($phone === '') fail('Please enter your phone number.');
        if (strlen($pw) < BSVED_MIN_PASSWORD) fail('Your password needs at least ' . BSVED_MIN_PASSWORD . ' characters.');
        if (strlen($pw) > 200) fail('That password is too long.');

        // Same person may already be registered (e.g. from bsve) under another app code: that's a different row.
        $pdo->beginTransaction();
        $s = $pdo->prepare('SELECT id FROM customers WHERE email = ? AND app_code = ? LIMIT 1');
        $s->execute([$email, BSVED_APP_CODE]);
        $id = $s->fetchColumn();
        if ($id !== false) {
            $c = $pdo->prepare('SELECT 1 FROM bsved_credentials WHERE customer_id = ?');
            $c->execute([(int)$id]);
            if ($c->fetchColumn()) {
                $pdo->rollBack();
                fail('That email is already registered. Please sign in instead.', 409);
            }
            // Row exists without a password (e.g. added by hand): let them set one.
        } else {
            $pdo->prepare('INSERT INTO customers (first_name, last_name, email, phone, app_code) VALUES (?, ?, ?, ?, ?)')
                ->execute([$first, $last, $email, $phone, BSVED_APP_CODE]);
            $id = $pdo->lastInsertId();
        }
        $pdo->prepare('INSERT INTO bsved_credentials (customer_id, password_hash, created_at, last_login) VALUES (?, ?, NOW(), NOW())')
            ->execute([(int)$id, hash_password($pw)]);
        $token = issue_token($pdo, (int)$id);
        $pdo->commit();
        reply(['ok' => true, 'token' => $token, 'name' => "$first $last", 'email' => $email]);
    }

    if ($action === 'login') {
        $email = clean('email', 255);
        $pw = (string)($_POST['password'] ?? '');
        $key = attempt_key($email);
        if (too_many_fails($pdo, $key)) fail('Too many failed attempts. Please wait 15 minutes and try again.', 429);

        $s = $pdo->prepare('SELECT c.id, c.first_name, c.last_name, c.email, k.password_hash
                            FROM customers c JOIN bsved_credentials k ON k.customer_id = c.id
                            WHERE c.email = ? AND c.app_code = ? LIMIT 1');
        $s->execute([$email, BSVED_APP_CODE]);
        $u = $s->fetch(PDO::FETCH_ASSOC);
        // Verify against a dummy hash when the user is unknown, so timing doesn't reveal who is registered.
        $ok = password_verify($pw, $u['password_hash'] ?? hash_password('timing-equalizer')) && $u;
        if (!$ok) {
            $pdo->prepare('INSERT INTO bsved_attempts (akey, at) VALUES (?, ?)')->execute([$key, time()]);
            fail('Email or password is not right.', 401);
        }
        if (password_needs_rehash($u['password_hash'], defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT)) {
            $pdo->prepare('UPDATE bsved_credentials SET password_hash = ? WHERE customer_id = ?')
                ->execute([hash_password($pw), $u['id']]);
        }
        $pdo->prepare('UPDATE bsved_credentials SET last_login = NOW() WHERE customer_id = ?')->execute([$u['id']]);
        $pdo->prepare('DELETE FROM bsved_attempts WHERE akey = ?')->execute([$key]);
        $pdo->prepare('DELETE FROM bsved_sessions WHERE customer_id = ? AND expires_at < NOW()')->execute([$u['id']]);
        reply(['ok' => true, 'token' => issue_token($pdo, (int)$u['id']),
               'name' => $u['first_name'] . ' ' . $u['last_name'], 'email' => $u['email']]);
    }

    if ($action === 'session' || $action === 'logout') {
        $th = hash('sha256', (string)($_POST['token'] ?? ''));
        if ($action === 'logout') {
            $pdo->prepare('DELETE FROM bsved_sessions WHERE token_hash = ?')->execute([$th]);
            reply(['ok' => true]);
        }
        $s = $pdo->prepare('SELECT c.first_name, c.last_name, c.email FROM bsved_sessions t
                            JOIN customers c ON c.id = t.customer_id
                            WHERE t.token_hash = ? AND t.expires_at > NOW() LIMIT 1');
        $s->execute([$th]);
        $u = $s->fetch(PDO::FETCH_ASSOC);
        if (!$u) fail('Your sign-in has expired. Please sign in again.', 401);
        reply(['ok' => true, 'name' => $u['first_name'] . ' ' . $u['last_name'], 'email' => $u['email']]);
    }

    fail('Unknown action.');
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log('bsved_api.php: ' . $e->getMessage());
    fail('Sorry, the server could not complete that right now. Please try again later.', 500);
}
