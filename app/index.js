const fs = require("fs");
const path = require("path");
const https = require("https");
const { spawn, execFileSync } = require("child_process");

const PORT = process.env.PORT || 3000;

const APP_ROOT = __dirname;
const KUMA_DIR = path.join(APP_ROOT, "uptime-kuma");
const VERSION_FILE = path.join(KUMA_DIR, ".installed-version");

const GITHUB_API =
    "https://api.github.com/repos/louislam/uptime-kuma/releases/latest";

function log(message) {
    console.log(`[Uptime Kuma] ${message}`);
}

function request(url, redirectCount = 0) {
    return new Promise((resolve, reject) => {
        if (redirectCount > 5) {
            reject(new Error("重定向次数过多"));
            return;
        }

        const req = https.get(
            url,
            {
                headers: {
                    "User-Agent": "uptime-kuma-auto-deployer",
                    "Accept": "application/vnd.github+json"
                }
            },
            (res) => {

                // 处理 GitHub 重定向
                if (
                    res.statusCode >= 300 &&
                    res.statusCode < 400 &&
                    res.headers.location
                ) {
                    res.resume();

                    request(
                        res.headers.location,
                        redirectCount + 1
                    )
                        .then(resolve)
                        .catch(reject);

                    return;
                }

                const chunks = [];

                res.on("data", chunk => {
                    chunks.push(chunk);
                });

                res.on("end", () => {

                    const data = Buffer.concat(chunks);

                    if (
                        res.statusCode >= 200 &&
                        res.statusCode < 300
                    ) {
                        resolve(data);
                    } else {
                        reject(
                            new Error(
                                `HTTP ${res.statusCode}: ${data
                                    .toString()
                                    .slice(0, 500)}`
                            )
                        );
                    }
                });
            }
        );

        req.setTimeout(60000, () => {
            req.destroy(
                new Error("请求超时")
            );
        });

        req.on("error", reject);
    });
}


// 获取 GitHub 最新 Release
async function getLatestRelease() {

    log("正在获取 Uptime Kuma 最新版本...");

    const data = await request(GITHUB_API);

    const release = JSON.parse(
        data.toString()
    );

    if (!release.tag_name) {
        throw new Error(
            "GitHub API 没有返回版本号"
        );
    }

    return {
        version: release.tag_name,
        tarballUrl: release.tarball_url
    };
}


// 下载源码
async function download(url, file) {

    log("正在下载 Uptime Kuma：");
    log(url);

    const data = await request(url);

    fs.writeFileSync(
        file,
        data
    );

    log(
        `下载完成 ${(data.length / 1024 / 1024).toFixed(2)} MB`
    );
}


// 执行命令
function run(command, args, cwd) {

    log(
        `执行：${command} ${args.join(" ")}`
    );

    execFileSync(
        command,
        args,
        {
            cwd,
            stdio: "inherit",
            env: {
                ...process.env
            }
        }
    );
}


// 检查 Node.js
function checkNode() {

    const major = Number(
        process.versions.node.split(".")[0]
    );

    log(
        `Node.js ${process.version}`
    );

    if (major < 20) {
        throw new Error(
            "Uptime Kuma 2.x 需要 Node.js >= 20.4"
        );
    }
}


// 解压 Uptime Kuma
function extractTar(tarFile, destination) {

    fs.mkdirSync(
        destination,
        {
            recursive: true
        }
    );

    run(
        "tar",
        [
            "-xzf",
            tarFile,
            "-C",
            destination
        ],
        APP_ROOT
    );
}


// 查找解压后的目录
function findExtractedDirectory(tempDir) {

    const files = fs.readdirSync(
        tempDir,
        {
            withFileTypes: true
        }
    );

    for (const item of files) {

        if (!item.isDirectory()) {
            continue;
        }

        const possible = path.join(
            tempDir,
            item.name,
            "package.json"
        );

        if (fs.existsSync(possible)) {
            return path.join(
                tempDir,
                item.name
            );
        }
    }

    throw new Error(
        "解压后没有找到 Uptime Kuma"
    );
}


// 读取当前安装版本
function getInstalledVersion() {

    if (
        !fs.existsSync(VERSION_FILE)
    ) {
        return null;
    }

    try {

        return fs.readFileSync(
            VERSION_FILE,
            "utf8"
        ).trim();

    } catch {
        return null;
    }
}


// 保存版本
function saveVersion(version) {

    fs.mkdirSync(
        KUMA_DIR,
        {
            recursive: true
        }
    );

    fs.writeFileSync(
        VERSION_FILE,
        version
    );
}


// 安装最新 Uptime Kuma
async function install(version, tarballUrl) {

    log(
        `准备安装 Uptime Kuma ${version}`
    );

    const tempDir = path.join(
        APP_ROOT,
        ".kuma-download"
    );

    const archive = path.join(
        APP_ROOT,
        `.uptime-kuma-${Date.now()}.tar.gz`
    );

    // 清理旧临时目录
    if (
        fs.existsSync(tempDir)
    ) {
        fs.rmSync(
            tempDir,
            {
                recursive: true,
                force: true
            }
        );
    }

    fs.mkdirSync(
        tempDir,
        {
            recursive: true
        }
    );

    try {

        // 下载
        await download(
            tarballUrl,
            archive
        );

        // 解压
        log("正在解压 Uptime Kuma...");

        extractTar(
            archive,
            tempDir
        );

        const extracted =
            findExtractedDirectory(
                tempDir
            );

        // 临时安装目录
        const newDir = path.join(
            APP_ROOT,
            "uptime-kuma-new"
        );

        if (
            fs.existsSync(newDir)
        ) {
            fs.rmSync(
                newDir,
                {
                    recursive: true,
                    force: true
                }
            );
        }

        fs.renameSync(
            extracted,
            newDir
        );

        // 保存原来的 data
        const oldData =
            path.join(
                KUMA_DIR,
                "data"
            );

        const newData =
            path.join(
                newDir,
                "data"
            );

        if (
            fs.existsSync(oldData)
        ) {

            log(
                "发现旧版数据，正在保留..."
            );

            fs.cpSync(
                oldData,
                newData,
                {
                    recursive: true
                }
            );
        }

        // 删除旧版本
        if (
            fs.existsSync(KUMA_DIR)
        ) {

            fs.rmSync(
                KUMA_DIR,
                {
                    recursive: true,
                    force: true
                }
            );
        }

        // 新版本改名
        fs.renameSync(
            newDir,
            KUMA_DIR
        );

        // 安装依赖
        log(
            "正在安装 Uptime Kuma 依赖..."
        );

        run(
            "npm",
            [
                "install",
                "--omit=dev",
                "--no-audit"
            ],
            KUMA_DIR
        );

        // 下载官方 dist
        log(
            "正在下载官方预构建 dist..."
        );

        run(
            "npm",
            [
                "run",
                "download-dist"
            ],
            KUMA_DIR
        );

        // 保存版本
        saveVersion(version);

        log(
            `Uptime Kuma ${version} 安装完成`
        );

    } finally {

        // 删除临时文件
        if (
            fs.existsSync(archive)
        ) {
            fs.rmSync(
                archive,
                {
                    force: true
                }
            );
        }

        if (
            fs.existsSync(tempDir)
        ) {
            fs.rmSync(
                tempDir,
                {
                    recursive: true,
                    force: true
                }
            );
        }
    }
}


// 启动 Uptime Kuma
function startKuma() {

    const server = path.join(
        KUMA_DIR,
        "server",
        "server.js"
    );

    if (
        !fs.existsSync(server)
    ) {
        throw new Error(
            "找不到 Uptime Kuma server/server.js"
        );
    }

    log("");
    log("==============================");
    log("启动 Uptime Kuma");
    log(`地址：0.0.0.0:${PORT}`);
    log("==============================");
    log("");

    const child = spawn(
        process.execPath,
        [
            server
        ],
        {
            cwd: KUMA_DIR,

            env: {
                ...process.env,

                HOST: "0.0.0.0",

                PORT: String(PORT),

                NODE_ENV:
                    process.env.NODE_ENV ||
                    "production"
            },

            stdio: "inherit"
        }
    );

    child.on(
        "error",
        error => {

            console.error(
                "[Uptime Kuma] 启动失败：",
                error
            );

            process.exit(1);
        }
    );

    child.on(
        "exit",
        code => {

            log(
                `Uptime Kuma 已退出，代码：${code}`
            );

            process.exit(
                code === null
                    ? 1
                    : code
            );
        }
    );

    process.on(
        "SIGTERM",
        () => {

            log(
                "收到 SIGTERM，正在停止..."
            );

            child.kill(
                "SIGTERM"
            );
        }
    );

    process.on(
        "SIGINT",
        () => {

            log(
                "收到 SIGINT，正在停止..."
            );

            child.kill(
                "SIGINT"
            );
        }
    );
}


// 主程序
async function main() {

    console.log("");
    console.log(
        "=========================================="
    );
    console.log(
        "       Uptime Kuma Auto Deploy"
    );
    console.log(
        "=========================================="
    );
    console.log("");

    try {

        checkNode();

        log(
            `平台 PORT = ${PORT}`
        );

        const latest =
            await getLatestRelease();

        log(
            `GitHub 最新版本：${latest.version}`
        );

        const current =
            getInstalledVersion();

        if (current) {

            log(
                `当前安装版本：${current}`
            );
        }

        // 已经是最新版
        if (
            current === latest.version &&
            fs.existsSync(
                path.join(
                    KUMA_DIR,
                    "server",
                    "server.js"
                )
            )
        ) {

            log(
                "已经是最新版本，无需重新下载。"
            );

        } else {

            log(
                `开始更新：${current || "未安装"} → ${latest.version}`
            );

            await install(
                latest.version,
                latest.tarballUrl
            );
        }

        startKuma();

    } catch (error) {

        console.error("");
        console.error(
            "=========================================="
        );
        console.error(
            " Uptime Kuma 部署失败"
        );
        console.error(
            "=========================================="
        );

        console.error(
            error.stack || error
        );

        process.exit(1);
    }
}

main();
