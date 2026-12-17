const process = require('node:process');

// 最早入口路由（2026-10-08）：批准运行时重定向必须先于运行数据加固与任何业务
// 模块加载；worker/打包可执行与无管理目标时保持原有自举语义，证明失败
// 则明确退出（不静默运行旧源）。详见 src/runtime/approved-runtime-entry.js。
require('./src/runtime/approved-runtime-entry').routeApprovedRuntime(process);

const { secureRuntimeDataTree } = require('./src/config/runtime-paths');

// 所有后续运行文件默认只允许当前系统用户读取；并修正既有数据文件权限。
process.umask(0o077);
secureRuntimeDataTree();
require('./src/runtime/optional-module-provider').start();

const {
    startAdminServer,
    emitRealtimeStatus,
    emitRealtimeLog,
    emitRealtimeAccountLog,
} = require('./src/controllers/admin');
const { createRuntimeEngine } = require('./src/runtime/runtime-engine');
const { createModuleLogger } = require('./src/services/logger');

const mainLogger = createModuleLogger('main');
const isWorkerProcess = process.env.FARM_WORKER === '1';

async function bootstrap() {
    if (isWorkerProcess) {
        require('./src/core/worker');
        return;
    }

    const runtimeEngine = createRuntimeEngine({
        processRef: process,
        runtimeMode: process.env.FARM_RUNTIME_MODE || require('./src/runtime/session-contract').defaultSessionMode({
            runtimeRoot: require('node:path').resolve(__dirname, '..'),
            dataDir: require('./src/config/runtime-paths').getDataDir(), packaged: Boolean(process.pkg),
        }),
        mainEntryPath: __filename,
        startAdminServer,
        onStatusSync: (accountId, status) => {
            emitRealtimeStatus(accountId, status);
        },
        onLog: (entry, accountId) => {
            if (accountId && entry) {
                entry.accountId = accountId;
            }
            emitRealtimeLog(entry);
        },
        onAccountLog: (entry) => {
            emitRealtimeAccountLog(entry);
        },
    });

    let shuttingDown = false;
    const detach = async () => {
        if (shuttingDown) return;
        shuttingDown = true;
        const timeout = setTimeout(() => process.exit(1), 10000);
        try { await runtimeEngine.detachAll(); clearTimeout(timeout); process.exit(0); }
        catch { process.exit(1); }
    };
    process.on('SIGTERM', detach); process.on('SIGINT', detach);

    runtimeEngine.start({
        startAdminServer: true,
        autoStartAccounts: true,
    }).catch((err) => {
        mainLogger.error('runtime bootstrap failed', {
            error: err && err.message ? err.message : String(err),
        });
    });
}

bootstrap().catch((err) => {
    console.error('Bootstrap failed:', err);
    process.exit(1);
});
