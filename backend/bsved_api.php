<?php
/**
 * bsved_api.php - Blue Sky Video Editor (desktop) registration and sign-in API.
 *
 * POST (form fields), JSON reply {ok:true,...} or {ok:false,error:"..."}:
 *   action=register  first_name,[middle_name],last_name,[suffix],email,phone,password  -> token
 *   action=login     email,password                             -> token
 *   action=session   token                                      -> still valid, and the subscription Active?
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

/**
 * The optional name columns (middle_name, suffix, name_seq) exist only after
 * backend/customers_name_columns.sql has been run on the shared customers table.
 * Until then registration keeps working with first and last name only.
 */
function name_cols(PDO $pdo): array
{
    static $cols = null;
    if ($cols === null) {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM customers') as $r) {
            $cols[strtolower($r['Field'])] = true;
        }
    }
    return $cols;
}

/** Extra SELECT columns for the name parts that exist, e.g. ", c.middle_name, c.suffix, c.name_seq". */
function name_select(PDO $pdo, string $alias = 'c'): string
{
    $have = name_cols($pdo);
    $out = '';
    foreach (['middle_name', 'suffix', 'name_seq'] as $col) {
        if (isset($have[$col])) $out .= ", $alias.$col";
    }
    return $out;
}

/** "Tony D Shen, Sr., 01": first [middle] last[, suffix][, two-digit number that tells equal names apart]. */
function display_name(array $r): string
{
    $name = trim($r['first_name'] . ' ' . trim((string)($r['middle_name'] ?? '')) . ' ' . $r['last_name']);
    $name = preg_replace('/\s+/u', ' ', $name);
    $suffix = trim((string)($r['suffix'] ?? ''));
    if ($suffix !== '') $name .= ', ' . $suffix;
    $seq = (int)($r['name_seq'] ?? 0);
    if ($seq > 0) $name .= ', ' . sprintf('%02d', $seq);
    return $name;
}

/**
 * The number that tells this person from earlier customers with the very same name
 * (first, middle, last and suffix, ignoring case) in this app: null for the first,
 * then 1, 2, 3 ... shown as 01, 02, 03. Call inside the registration transaction.
 */
function next_name_seq(PDO $pdo, string $first, string $middle, string $last, string $suffix): ?int
{
    $s = $pdo->prepare(
        "SELECT COUNT(*), COALESCE(MAX(name_seq), 0) FROM customers
         WHERE app_code = ? AND LOWER(first_name) = LOWER(?) AND LOWER(COALESCE(middle_name, '')) = LOWER(?)
           AND LOWER(last_name) = LOWER(?) AND LOWER(COALESCE(suffix, '')) = LOWER(?) FOR UPDATE"
    );
    $s->execute([BSVED_APP_CODE, $first, $middle, $last, $suffix]);
    [$count, $max] = array_map('intval', $s->fetch(PDO::FETCH_NUM));
    if ($count === 0) return null;
    $next = max($max, 0) + 1;
    if ($next > 99) fail('Too many customers share that exact name. Please add a middle name or suffix.');
    return $next;
}

/**
 * Which apps a customer may open lives in `apps` and `app_subscriptions`
 * (backend/apps_and_subscriptions.sql). Until that file has been run the tables
 * don't exist and nothing is checked, so deploying this first is safe.
 */
function subscriptions_ready(PDO $pdo): bool
{
    static $ready = null;
    if ($ready === null) {
        try {
            $pdo->query('SELECT 1 FROM app_subscriptions LIMIT 1');
            $pdo->query('SELECT 1 FROM apps LIMIT 1');
            $ready = true;
        } catch (PDOException $e) {
            // "Table doesn't exist" (1146), or "SELECT denied" (1142): the web user has no rights on a table
            // that was never created, and MySQL reports that instead. Anything else is a real error.
            if (!in_array((int)($e->errorInfo[1] ?? 0), [1146, 1142], true)) throw $e;
            $ready = false;
        }
    }
    return $ready;
}

/** A new customer starts with an Active subscription to this app. No-op until the tables exist. */
function start_subscription(PDO $pdo, int $customerId, string $note = ''): void
{
    if (!subscriptions_ready($pdo)) return;
    $pdo->prepare("INSERT IGNORE INTO app_subscriptions (customer_id, app_id, status, subscribed_at, status_changed_at, notes)
                   VALUES (?, ?, 'Active', NOW(), NOW(), ?)")
        ->execute([$customerId, BSVED_APP_CODE, $note !== '' ? $note : null]);
}

/**
 * Called whenever the app is opened (sign-in and start-up): null when the customer may use it,
 * otherwise the message to show. A customer with no subscription row (added by hand, or before
 * subscriptions existed) counts as subscribed and gets an Active row.
 */
function subscription_block(PDO $pdo, int $customerId): ?string
{
    if (!subscriptions_ready($pdo)) return null;
    $s = $pdo->prepare('SELECT s.status, a.app_name FROM app_subscriptions s
                        LEFT JOIN apps a ON a.app_id = s.app_id
                        WHERE s.customer_id = ? AND s.app_id = ?');
    $s->execute([$customerId, BSVED_APP_CODE]);
    $row = $s->fetch(PDO::FETCH_ASSOC);
    if (!$row) {
        start_subscription($pdo, $customerId, 'created automatically on first use');
        return null;
    }
    $app = $row['app_name'] ?: 'Blue Sky Video Editor';
    if ($row['status'] === 'Active') {
        $pdo->prepare('UPDATE app_subscriptions SET last_opened_at = NOW() WHERE customer_id = ? AND app_id = ?')
            ->execute([$customerId, BSVED_APP_CODE]);
        return null;
    }
    return $row['status'] === 'Suspended'
        ? "Your $app account is suspended. Please contact support@datacommlab.com."
        : "Your subscription to $app is no longer active. Please contact support@datacommlab.com to resubscribe.";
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
        $middle = clean('middle_name', 50);
        $last  = clean('last_name', 50);
        $suffix = clean('suffix', 20);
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
        $have = name_cols($pdo);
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
            $cols = ['first_name' => $first, 'last_name' => $last, 'email' => $email, 'phone' => $phone, 'app_code' => BSVED_APP_CODE];
            if (isset($have['middle_name'])) $cols['middle_name'] = $middle !== '' ? $middle : null;
            if (isset($have['suffix']))      $cols['suffix']      = $suffix !== '' ? $suffix : null;
            if (isset($have['middle_name'], $have['suffix'], $have['name_seq'])) {
                $cols['name_seq'] = next_name_seq($pdo, $first, $middle, $last, $suffix);
            } elseif ($middle !== '' || $suffix !== '') {
                error_log('bsved_api.php: customers lacks the name columns; run customers_name_columns.sql (middle name / suffix not saved)');
            }
            $pdo->prepare('INSERT INTO customers (' . implode(', ', array_keys($cols)) . ') VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ')')
                ->execute(array_values($cols));
            $id = $pdo->lastInsertId();
        }
        start_subscription($pdo, (int)$id);
        $row = $pdo->prepare('SELECT c.first_name, c.last_name' . name_select($pdo) . ' FROM customers c WHERE c.id = ?');
        $row->execute([(int)$id]);
        $shown = display_name($row->fetch(PDO::FETCH_ASSOC));
        $pdo->prepare('INSERT INTO bsved_credentials (customer_id, password_hash, created_at, last_login) VALUES (?, ?, NOW(), NOW())')
            ->execute([(int)$id, hash_password($pw)]);
        $token = issue_token($pdo, (int)$id);
        $pdo->commit();
        reply(['ok' => true, 'token' => $token, 'name' => $shown, 'email' => $email]);
    }

    if ($action === 'login') {
        $email = clean('email', 255);
        $pw = (string)($_POST['password'] ?? '');
        $key = attempt_key($email);
        if (too_many_fails($pdo, $key)) fail('Too many failed attempts. Please wait 15 minutes and try again.', 429);

        $s = $pdo->prepare('SELECT c.id, c.first_name, c.last_name, c.email' . name_select($pdo) . ', k.password_hash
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
        if (($blocked = subscription_block($pdo, (int)$u['id'])) !== null) {
            $pdo->prepare('DELETE FROM bsved_attempts WHERE akey = ?')->execute([$key]);
            fail($blocked, 403);
        }
        $pdo->prepare('UPDATE bsved_credentials SET last_login = NOW() WHERE customer_id = ?')->execute([$u['id']]);
        $pdo->prepare('DELETE FROM bsved_attempts WHERE akey = ?')->execute([$key]);
        $pdo->prepare('DELETE FROM bsved_sessions WHERE customer_id = ? AND expires_at < NOW()')->execute([$u['id']]);
        reply(['ok' => true, 'token' => issue_token($pdo, (int)$u['id']),
               'name' => display_name($u), 'email' => $u['email']]);
    }

    if ($action === 'session' || $action === 'logout') {
        $th = hash('sha256', (string)($_POST['token'] ?? ''));
        if ($action === 'logout') {
            $pdo->prepare('DELETE FROM bsved_sessions WHERE token_hash = ?')->execute([$th]);
            reply(['ok' => true]);
        }
        $s = $pdo->prepare('SELECT c.id, c.first_name, c.last_name, c.email' . name_select($pdo) . ' FROM bsved_sessions t
                            JOIN customers c ON c.id = t.customer_id
                            WHERE t.token_hash = ? AND t.expires_at > NOW() LIMIT 1');
        $s->execute([$th]);
        $u = $s->fetch(PDO::FETCH_ASSOC);
        if (!$u) fail('Your sign-in has expired. Please sign in again.', 401);
        if (($blocked = subscription_block($pdo, (int)$u['id'])) !== null) fail($blocked, 403);
        reply(['ok' => true, 'name' => display_name($u), 'email' => $u['email']]);
    }

    fail('Unknown action.');
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log('bsved_api.php: ' . $e->getMessage());
    fail('Sorry, the server could not complete that right now. Please try again later.', 500);
}
