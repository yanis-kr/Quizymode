// @vitest-environment node
// #1091: the lint guard against JSX text that browser translation can freeze or break.
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const RULE = "quizymode/translation-safe-text";
// Not on disk, so the type service needs to be told to accept it.
const FIXTURE = "src/translationRuleFixture.tsx";

let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({
    overrideConfig: {
      files: [FIXTURE],
      languageOptions: {
        parserOptions: { projectService: { allowDefaultProject: [FIXTURE], defaultProject: "tsconfig.app.json" } },
      },
    },
  });
});

async function findings(jsx: string): Promise<(string | undefined)[]> {
  const code = `declare const count: number;\ndeclare const on: boolean;\ndeclare const note: string | undefined;\nexport const Fixture = () => ${jsx};\n`;
  const [result] = await eslint.lintText(code, { filePath: FIXTURE });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.filter((message) => message.ruleId === RULE).map((message) => message.messageId);
}

describe("translation-safe-text", () => {
  it.each([
    ["a value interpolated beside its label", "<p>Score: {count}</p>", "split"],
    ["two values side by side", "<p>{count}{note}</p>", "split"],
    ["an element that comes and goes beside bare text", "<button>{on && <svg />}Save</button>", "conditional"],
    ["a swapped element beside bare text", "<button>{on ? <svg /> : <img alt='' />}Save</button>", "conditional"],
    ["an optional string beside an element", "<p><svg />{note}</p>", "conditional"],
    ["a changing value in an inline element inside a sentence", "<p>Time left <span>{count}</span></p>", "copied"],
  ])("flags %s", async (_name, jsx, messageId) => {
    expect(await findings(jsx)).toEqual([messageId]);
  }, 60_000);

  it.each([
    ["one template string", "<p>{`Score: ${count}`}</p>"],
    ["a single value", "<p>{count}</p>"],
    ["a wrapped label beside a conditional element", "<button>{on && <svg />}<span>Save</span></button>"],
    ["a label and a value in their own elements", "<div><span>Time left</span><span>{count}</span></div>"],
    ["static text around a static element", "<p>Read the <a href='/x'>policy</a> first.</p>"],
  ])("allows %s", async (_name, jsx) => {
    expect(await findings(jsx)).toEqual([]);
  }, 60_000);

  it("blocks in visitor and signed-in pages and only warns in admin pages", async () => {
    const severity = async (file: string) => (await eslint.calculateConfigForFile(file))?.rules?.[RULE]?.[0];
    expect(await severity("src/features/home/pages/HomePage.tsx")).toBe(2);
    expect(await severity("src/features/admin/pages/AdminDashboardPage.tsx")).toBe(1);
  });
});
