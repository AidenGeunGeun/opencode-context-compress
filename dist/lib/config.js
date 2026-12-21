import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { parse } from "jsonc-parser";
import { isRecord } from "./shared-utils.js";
const DEFAULT_AUTO_COMPRESSION = {
    enabled: true,
    contextWindowRatio: 0.9,
    tokenThreshold: 432_000,
};
function isContextWindowRatio(value) {
    return typeof value === "number" && value > 0 && value <= 1;
}
function isTokenThreshold(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}
const PERMISSIONS = ["ask", "allow", "deny"];
function isOneOf(values, value) {
    return values.some((candidate) => candidate === value);
}
const VALID_CONFIG_KEYS = new Set([
    "$schema",
    "enabled",
    "pruning",
    "debug",
    "dailyLog",
    "autoCompression",
    "autoCompression.enabled",
    "autoCompression.contextWindowRatio",
    "autoCompression.tokenThreshold",
    "commands",
    "commands.enabled",
    "tools",
    "tools.compress",
    "tools.compress.permission",
]);
function getConfigKeyPaths(obj, prefix = "") {
    const keys = [];
    for (const [key, value] of Object.entries(obj)) {
        const fullKey = prefix ? `${prefix}.${key}` : key;
        keys.push(fullKey);
        if (isRecord(value)) {
            keys.push(...getConfigKeyPaths(value, fullKey));
        }
    }
    return keys;
}
function typeName(value) {
    if (value === null)
        return "null";
    return Array.isArray(value) ? "array" : typeof value;
}
function validateConfigTypes(config) {
    const errors = [];
    if (config.enabled !== undefined && typeof config.enabled !== "boolean") {
        errors.push({ key: "enabled", expected: "boolean", actual: typeName(config.enabled) });
    }
    if (config.pruning !== undefined && typeof config.pruning !== "boolean") {
        errors.push({ key: "pruning", expected: "boolean", actual: typeName(config.pruning) });
    }
    if (config.debug !== undefined && typeof config.debug !== "boolean") {
        errors.push({ key: "debug", expected: "boolean", actual: typeName(config.debug) });
    }
    if (config.dailyLog !== undefined && typeof config.dailyLog !== "boolean") {
        errors.push({ key: "dailyLog", expected: "boolean", actual: typeName(config.dailyLog) });
    }
    const autoCompression = config.autoCompression;
    if (autoCompression !== undefined) {
        if (!isRecord(autoCompression)) {
            errors.push({
                key: "autoCompression",
                expected: "object",
                actual: typeName(autoCompression),
            });
        }
        else {
            if (autoCompression.enabled !== undefined &&
                typeof autoCompression.enabled !== "boolean") {
                errors.push({
                    key: "autoCompression.enabled",
                    expected: "boolean",
                    actual: typeName(autoCompression.enabled),
                });
            }
            if (autoCompression.contextWindowRatio !== undefined &&
                !isContextWindowRatio(autoCompression.contextWindowRatio)) {
                errors.push({
                    key: "autoCompression.contextWindowRatio",
                    expected: "number greater than 0 and at most 1",
                    actual: JSON.stringify(autoCompression.contextWindowRatio),
                });
            }
            if (autoCompression.tokenThreshold !== undefined &&
                !isTokenThreshold(autoCompression.tokenThreshold)) {
                errors.push({
                    key: "autoCompression.tokenThreshold",
                    expected: "positive finite number",
                    actual: JSON.stringify(autoCompression.tokenThreshold),
                });
            }
        }
    }
    const commands = config.commands;
    if (commands !== undefined) {
        if (isRecord(commands)) {
            if (commands.enabled !== undefined && typeof commands.enabled !== "boolean") {
                errors.push({
                    key: "commands.enabled",
                    expected: "boolean",
                    actual: typeName(commands.enabled),
                });
            }
        }
        else {
            errors.push({
                key: "commands",
                expected: "{ enabled: boolean }",
                actual: typeName(commands),
            });
        }
    }
    const tools = config.tools;
    if (isRecord(tools) && isRecord(tools.compress)) {
        const compress = tools.compress;
        if (compress.permission !== undefined) {
            if (!isOneOf(PERMISSIONS, compress.permission)) {
                errors.push({
                    key: "tools.compress.permission",
                    expected: '"ask" | "allow" | "deny"',
                    actual: JSON.stringify(compress.permission),
                });
            }
        }
    }
    return errors;
}
function showConfigValidationWarnings(configPath, configData, isProject) {
    const invalidKeys = getConfigKeyPaths(configData).filter((key) => !VALID_CONFIG_KEYS.has(key));
    const typeErrors = validateConfigTypes(configData);
    if (invalidKeys.length === 0 && typeErrors.length === 0) {
        return;
    }
    const configType = isProject ? "project config" : "config";
    const messages = [];
    if (invalidKeys.length > 0) {
        const keyList = invalidKeys.slice(0, 3).join(", ");
        const suffix = invalidKeys.length > 3 ? ` (+${invalidKeys.length - 3} more)` : "";
        messages.push(`Unknown keys: ${keyList}${suffix}`);
    }
    if (typeErrors.length > 0) {
        for (const err of typeErrors.slice(0, 2)) {
            messages.push(`${err.key}: expected ${err.expected}, got ${err.actual}`);
        }
        if (typeErrors.length > 2) {
            messages.push(`(+${typeErrors.length - 2} more type errors)`);
        }
    }
    console.warn(`Context Compress: Invalid ${configType}\n${configPath}\n${messages.join("\n")}`);
}
const defaultConfig = {
    enabled: true,
    pruning: true,
    debug: false,
    commands: {
        enabled: true,
    },
    autoCompression: { ...DEFAULT_AUTO_COMPRESSION },
    tools: {
        compress: {
            permission: "allow",
        },
    },
};
const GLOBAL_CONFIG_DIR = process.env.XDG_CONFIG_HOME
    ? join(process.env.XDG_CONFIG_HOME, "opencode")
    : join(homedir(), ".config", "opencode");
const GLOBAL_CONFIG_PATH_JSONC = join(GLOBAL_CONFIG_DIR, "compress.jsonc");
const GLOBAL_CONFIG_PATH_JSON = join(GLOBAL_CONFIG_DIR, "compress.json");
function findOpencodeDir(startDir) {
    let current = startDir;
    while (current !== "/") {
        const candidate = join(current, ".opencode");
        if (existsSync(candidate) && statSync(candidate).isDirectory()) {
            return candidate;
        }
        const parent = dirname(current);
        if (parent === current)
            break;
        current = parent;
    }
    return null;
}
function getConfigPaths(ctx) {
    let globalPath = null;
    if (existsSync(GLOBAL_CONFIG_PATH_JSONC)) {
        globalPath = GLOBAL_CONFIG_PATH_JSONC;
    }
    else if (existsSync(GLOBAL_CONFIG_PATH_JSON)) {
        globalPath = GLOBAL_CONFIG_PATH_JSON;
    }
    let configDirPath = null;
    const opencodeConfigDir = process.env.OPENCODE_CONFIG_DIR;
    if (opencodeConfigDir) {
        const configJsonc = join(opencodeConfigDir, "compress.jsonc");
        const configJson = join(opencodeConfigDir, "compress.json");
        if (existsSync(configJsonc)) {
            configDirPath = configJsonc;
        }
        else if (existsSync(configJson)) {
            configDirPath = configJson;
        }
    }
    let projectPath = null;
    if (ctx?.directory) {
        const opencodeDir = findOpencodeDir(ctx.directory);
        if (opencodeDir) {
            const projectJsonc = join(opencodeDir, "compress.jsonc");
            const projectJson = join(opencodeDir, "compress.json");
            if (existsSync(projectJsonc)) {
                projectPath = projectJsonc;
            }
            else if (existsSync(projectJson)) {
                projectPath = projectJson;
            }
        }
    }
    return { global: globalPath, configDir: configDirPath, project: projectPath };
}
function createDefaultConfig() {
    if (!existsSync(GLOBAL_CONFIG_DIR)) {
        mkdirSync(GLOBAL_CONFIG_DIR, { recursive: true });
    }
    const configContent = `{
  "$schema": "https://unpkg.com/@skybluejacket/opencode-context-compress@1/compress.schema.json"
}
`;
    writeFileSync(GLOBAL_CONFIG_PATH_JSONC, configContent, "utf-8");
}
function loadConfigFile(configPath) {
    let fileContent;
    try {
        fileContent = readFileSync(configPath, "utf-8");
    }
    catch {
        return { data: null };
    }
    try {
        const parsed = parse(fileContent);
        if (!isRecord(parsed)) {
            return { data: null, parseError: "Config file is empty or invalid" };
        }
        return { data: parsed };
    }
    catch (error) {
        return {
            data: null,
            parseError: error instanceof Error && error.message ? error.message : "Failed to parse config",
        };
    }
}
function mergeTools(base, override) {
    if (!isRecord(override))
        return base;
    const compress = isRecord(override.compress) ? override.compress : {};
    return {
        compress: {
            permission: isOneOf(PERMISSIONS, compress.permission)
                ? compress.permission
                : base.compress.permission,
        },
    };
}
function mergeCommands(base, override) {
    if (!isRecord(override))
        return base;
    return {
        enabled: typeof override.enabled === "boolean" ? override.enabled : base.enabled,
    };
}
function mergeAutoCompression(base, override) {
    if (!isRecord(override))
        return base;
    return {
        enabled: typeof override.enabled === "boolean" ? override.enabled : base.enabled,
        contextWindowRatio: isContextWindowRatio(override.contextWindowRatio)
            ? override.contextWindowRatio
            : base.contextWindowRatio,
        tokenThreshold: isTokenThreshold(override.tokenThreshold)
            ? override.tokenThreshold
            : base.tokenThreshold,
    };
}
function mergeConfigLayer(config, data) {
    return {
        enabled: typeof data.enabled === "boolean" ? data.enabled : config.enabled,
        pruning: typeof data.pruning === "boolean" ? data.pruning : config.pruning,
        debug: typeof data.debug === "boolean" ? data.debug : config.debug,
        dailyLog: typeof data.dailyLog === "boolean" ? data.dailyLog : config.dailyLog,
        commands: mergeCommands(config.commands, data.commands),
        autoCompression: mergeAutoCompression(config.autoCompression, data.autoCompression),
        tools: mergeTools(config.tools, data.tools),
    };
}
function deepCloneConfig(config) {
    return {
        ...config,
        commands: { ...config.commands },
        autoCompression: { ...config.autoCompression },
        tools: {
            compress: { ...config.tools.compress },
        },
    };
}
const signatures = new WeakMap();
function configSignature(paths) {
    return JSON.stringify([paths.global, paths.configDir, paths.project].map((path) => {
        try {
            return [path, path ? readFileSync(path, "utf-8") : null];
        }
        catch {
            return [path, null];
        }
    }));
}
// Consumers retain this object, so refresh it in place.
export function refreshConfig(config, ctx) {
    if (signatures.get(config) === configSignature(getConfigPaths(ctx)))
        return;
    const fresh = getConfig(ctx);
    Object.assign(config, fresh);
    signatures.set(config, signatures.get(fresh) ?? "");
}
export function getConfig(ctx) {
    let config = deepCloneConfig(defaultConfig);
    const configPaths = getConfigPaths(ctx);
    const signature = configSignature(configPaths);
    if (configPaths.global) {
        const result = loadConfigFile(configPaths.global);
        if (result.parseError) {
            console.warn(`Context Compress: Invalid config\n${configPaths.global}\n${result.parseError}\nUsing default values`);
        }
        else if (result.data) {
            showConfigValidationWarnings(configPaths.global, result.data, false);
            config = mergeConfigLayer(config, result.data);
        }
    }
    else {
        createDefaultConfig();
    }
    if (configPaths.configDir) {
        const result = loadConfigFile(configPaths.configDir);
        if (result.parseError) {
            console.warn(`Context Compress: Invalid configDir config\n${configPaths.configDir}\n${result.parseError}\nUsing global/default values`);
        }
        else if (result.data) {
            showConfigValidationWarnings(configPaths.configDir, result.data, true);
            config = mergeConfigLayer(config, result.data);
        }
    }
    if (configPaths.project) {
        const result = loadConfigFile(configPaths.project);
        if (result.parseError) {
            console.warn(`Context Compress: Invalid project config\n${configPaths.project}\n${result.parseError}\nUsing global/default values`);
        }
        else if (result.data) {
            showConfigValidationWarnings(configPaths.project, result.data, true);
            config = mergeConfigLayer(config, result.data);
        }
    }
    signatures.set(config, signature);
    return config;
}
//# sourceMappingURL=config.js.map