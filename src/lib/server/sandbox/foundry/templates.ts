import { z } from "zod";
import { encodeFunctionData, getAddress, isAddress, keccak256, parseAbiItem, toBytes, type Hex } from "viem";
import { privateKeyToAddress } from "viem/accounts";

/**
 * Built-in PoC harnesses. Every template is generated server-side from validated
 * parameters (no string interpolation of raw user input into Solidity).
 *
 * Convention for exploit templates and custom harnesses: a test PASSES when the
 * exploit condition holds (e.g. an arbitrary caller succeeded, attacker profited).
 */

export const FOUNDRY_TEMPLATE_IDS = ["custom", "unprotected_call", "value_extraction", "tx_replay"] as const;
export type FoundryTemplateId = (typeof FOUNDRY_TEMPLATE_IDS)[number];

/** Same address forge-std's makeAddr("attacker") produces. */
export const ATTACKER_ADDRESS = privateKeyToAddress(keccak256(toBytes("attacker")));

export const FOUNDRY_TEMPLATES: Array<{ id: FoundryTemplateId; label: string; description: string; fields: string[] }> = [
  {
    id: "unprotected_call",
    label: "Unprotected privileged call",
    description: "An arbitrary attacker calls a function that should be restricted. PASS = the call succeeded (access control missing).",
    fields: ["target", "signature", "args"],
  },
  {
    id: "value_extraction",
    label: "Value extraction",
    description: "Attacker calls the target and we measure native/ERC-20 balance change. PASS = attacker ends with more than they started.",
    fields: ["target", "signature", "args", "value", "tokens"],
  },
  {
    id: "tx_replay",
    label: "Exploit transaction replay",
    description: "Fork at a historical transaction and re-execute it, recording native and ERC-20 balance changes of the involved addresses. For incident reconstruction.",
    fields: ["txHash", "watch", "tokens"],
  },
  {
    id: "custom",
    label: "Custom Foundry test",
    description: "Your own forge-std test. Write assertions so a passing test means the exploit works.",
    fields: ["source"],
  },
];

const hexAddr = z.string().refine((v) => isAddress(v), "Invalid EVM address.");
const signature = z
  .string()
  .trim()
  .max(256)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*\([A-Za-z0-9_,\[\] ]*\)$/, "Use a function signature like setOwner(address).");

/** Args may use the literal "ATTACKER" for the attacker address. */
const args = z.array(z.union([z.string().max(512), z.number(), z.boolean()])).max(16).default([]);

export const TemplateParams = {
  unprotected_call: z.object({ target: hexAddr, signature, args }),
  value_extraction: z.object({
    target: hexAddr,
    signature,
    args,
    value: z.string().regex(/^\d{1,30}$/, "value must be wei as an integer string").default("0"),
    tokens: z.array(hexAddr).max(8).default([]),
  }),
  tx_replay: z.object({
    txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "Transaction hash required."),
    watch: z.array(hexAddr).max(12).default([]),
    /** ERC-20s whose balances are measured for every watched address. */
    tokens: z.array(hexAddr).max(8).default([]),
  }),
  custom: z.object({}),
};

const MAX_SOURCE = 64_000;
const FORBIDDEN = [
  /\bvm\s*\.\s*ffi\b/,
  /\bvm\s*\.\s*(readFile|readLine|writeFile|writeLine|removeFile|closeFile|copyFile|createDir|removeDir|readDir|fsMetadata|projectRoot|tryFfi)\b/,
  /\bvm\s*\.\s*(broadcast|startBroadcast|stopBroadcast|signDelegation|signAndAttachDelegation)\b/,
  /\bvm\s*\.\s*(rpc|setEnv)\b/,
];

/** Light static gate for custom harnesses (foundry.toml also disables ffi + fs access). */
export function checkCustomSource(source: string): string | null {
  if (!source || source.length > MAX_SOURCE) return `Custom source must be 1–${MAX_SOURCE} characters.`;
  if (!/\bcontract\s+\w+\s+is\s+[^{]*\bTest\b/.test(source)) return "Custom source must define a contract that extends forge-std Test.";
  for (const re of FORBIDDEN) if (re.test(source)) return `Cheatcode not allowed in sandbox harnesses: ${source.match(re)?.[0]}`;
  if (/import\s+["'](?!forge-std\/)/.test(source) || /import\s+\{[^}]*\}\s+from\s+["'](?!forge-std\/)/.test(source)) {
    return "Only forge-std imports are available. Inline any interfaces you need.";
  }
  return null;
}

function encodeCall(sig: string, rawArgs: Array<string | number | boolean>): Hex {
  const item = parseAbiItem(`function ${sig}`) as any;
  const values = rawArgs.map((a) => (a === "ATTACKER" ? ATTACKER_ADDRESS : a));
  const coerced = (item.inputs || []).map((input: any, i: number) => {
    const v = values[i];
    if (v === undefined) throw new Error(`Missing argument ${i + 1} (${input.type}) for ${sig}.`);
    if (/^u?int/.test(input.type)) return BigInt(v as any);
    if (input.type === "bool") return v === true || v === "true";
    if (input.type === "address") return getAddress(String(v));
    return v;
  });
  if (values.length !== (item.inputs || []).length) throw new Error(`${sig} expects ${(item.inputs || []).length} argument(s), got ${values.length}.`);
  return encodeFunctionData({ abi: [item], functionName: item.name, args: coerced });
}

const HEADER = `// SPDX-License-Identifier: UNLICENSED
// Generated by ChainRivals Security Lab — runs on a disposable fork only.
pragma solidity ^0.8.20;

import "forge-std/Test.sol";

interface IERC20Like {
    function balanceOf(address) external view returns (uint256);
}
`;

export interface BuiltHarness {
  source: string;
  /** Whether the CLI should pass --fork-url (tx_replay creates its own fork). */
  cliFork: boolean;
  target?: string;
}

export function buildHarness(template: FoundryTemplateId, rawParams: unknown, customSource?: string): BuiltHarness {
  switch (template) {
    case "custom": {
      const err = checkCustomSource(customSource || "");
      if (err) throw new Error(err);
      return { source: customSource!, cliFork: true };
    }
    case "unprotected_call": {
      const p = TemplateParams.unprotected_call.parse(rawParams);
      const data = encodeCall(p.signature, p.args);
      const target = getAddress(p.target);
      return {
        target,
        cliFork: true,
        source: `${HEADER}
contract HarnessTest is Test {
    address constant TARGET = ${target};
    address attacker = makeAddr("attacker");

    /// PASS => an arbitrary caller executed ${p.signature} (missing access control).
    function test_exploit_unprotectedCall() public {
        require(TARGET.code.length > 0, "target has no code at fork block");
        vm.prank(attacker);
        (bool ok, bytes memory ret) = TARGET.call(hex"${data.slice(2)}");
        emit log_named_bytes("returndata", ret);
        assertTrue(ok, "call reverted for an arbitrary caller (access control held)");
    }
}
`,
      };
    }
    case "value_extraction": {
      const p = TemplateParams.value_extraction.parse(rawParams);
      const data = encodeCall(p.signature, p.args);
      const target = getAddress(p.target);
      const tokens = p.tokens.map((t) => getAddress(t));
      return {
        target,
        cliFork: true,
        source: `${HEADER}
contract HarnessTest is Test {
    address constant TARGET = ${target};
    address attacker = makeAddr("attacker");
    uint256 constant CALL_VALUE = ${p.value};

    function _tokens() internal pure returns (address[] memory list) {
        list = new address[](${tokens.length});
${tokens.map((t, i) => `        list[${i}] = ${t};`).join("\n")}
    }

    /// PASS => the attacker ends with more native or token value than they started with.
    function test_exploit_valueExtraction() public {
        require(TARGET.code.length > 0, "target has no code at fork block");
        vm.deal(attacker, CALL_VALUE + 1 ether);
        address[] memory toks = _tokens();
        uint256 nativeBefore = attacker.balance;
        uint256[] memory before = new uint256[](toks.length);
        for (uint256 i = 0; i < toks.length; i++) before[i] = IERC20Like(toks[i]).balanceOf(attacker);

        vm.prank(attacker);
        (bool ok, bytes memory ret) = TARGET.call{value: CALL_VALUE}(hex"${data.slice(2)}");
        emit log_named_bytes("returndata", ret);
        assertTrue(ok, "exploit call reverted");

        bool profited = attacker.balance > nativeBefore;
        emit log_named_int("native_delta_wei", int256(attacker.balance) - int256(nativeBefore));
        for (uint256 i = 0; i < toks.length; i++) {
            uint256 afterBal = IERC20Like(toks[i]).balanceOf(attacker);
            emit log_named_address("token", toks[i]);
            emit log_named_int("token_delta", int256(afterBal) - int256(before[i]));
            if (afterBal > before[i]) profited = true;
        }
        assertTrue(profited, "attacker did not profit");
    }
}
`,
      };
    }
    case "tx_replay": {
      const p = TemplateParams.tx_replay.parse(rawParams);
      const watch = p.watch.map((a) => getAddress(a));
      const tokens = p.tokens.map((t) => getAddress(t));
      return {
        cliFork: false,
        source: `${HEADER}
contract HarnessTest is Test {
    bytes32 constant TX = ${p.txHash.toLowerCase()};

    function _watch() internal pure returns (address[] memory list) {
        list = new address[](${watch.length});
${watch.map((a, i) => `        list[${i}] = ${a};`).join("\n")}
    }

    function _tokens() internal pure returns (address[] memory list) {
        list = new address[](${tokens.length});
${tokens.map((t, i) => `        list[${i}] = ${t};`).join("\n")}
    }

    function _tokenBalance(address token, address who) internal view returns (uint256) {
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSelector(IERC20Like.balanceOf.selector, who));
        return ok && ret.length >= 32 ? abi.decode(ret, (uint256)) : 0;
    }

    /// Forks at the transaction (state just before it), re-executes it and logs balance deltas.
    function test_replay() public {
        vm.createSelectFork(vm.envString("CR_FORK_URL"), TX);
        emit log_named_uint("fork_block", block.number);
        address[] memory w = _watch();
        address[] memory t = _tokens();
        uint256[] memory before = new uint256[](w.length);
        uint256[] memory tokBefore = new uint256[](w.length * t.length);
        for (uint256 i = 0; i < w.length; i++) {
            before[i] = w[i].balance;
            for (uint256 j = 0; j < t.length; j++) tokBefore[i * t.length + j] = _tokenBalance(t[j], w[i]);
        }

        vm.transact(TX);

        for (uint256 i = 0; i < w.length; i++) {
            emit log_named_address("address", w[i]);
            emit log_named_int("native_delta_wei", int256(w[i].balance) - int256(before[i]));
            for (uint256 j = 0; j < t.length; j++) {
                emit log_named_address("token", t[j]);
                emit log_named_int("token_delta", int256(_tokenBalance(t[j], w[i])) - int256(tokBefore[i * t.length + j]));
            }
        }
    }
}
`,
      };
    }
  }
}
