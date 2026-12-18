import { describe, expect, it } from "vitest";
import { icuArgumentNames } from "../../scripts/icu-arguments";

const sorted = (message: string) => icuArgumentNames(message)?.slice().sort() ?? null;

describe("icuArgumentNames (verificador de mensagens)", () => {
  it("lê argumentos simples, de número e de data", () => {
    expect(sorted("Olá, {name}!")).toEqual(["name"]);
    expect(sorted("{count, number} itens até {date, date, short}")).toEqual(["count", "date"]);
  });

  it("não confunde o texto de um ramo de uma palavra com argumento", () => {
    expect(sorted("({action, select, counter {contraproposta} other {envio}})")).toEqual(["action"]);
    expect(sorted("{decision, select, failed {Aprovado, mas não enviado} other {Decidido}}")).toEqual(["decision"]);
  });

  it("lê argumentos dentro de ramos aninhados e de plural", () => {
    expect(sorted("{count, plural, one {{scope, select, step {{project} · {step}} other {{project}}}} other {# em {project}}}"))
      .toEqual(["count", "project", "scope", "step"]);
    expect(sorted("{n, plural, offset:1 =0 {ninguém} other {{name} e mais #}}")).toEqual(["n", "name"]);
  });

  it("aceita ramo vazio e texto entre apóstrofos", () => {
    expect(sorted("{date, select, none {} other {até {date}}}")).toEqual(["date"]);
    expect(sorted("Use '{chaves}' assim, {name}. Don't worry.")).toEqual(["name"]);
  });

  it("devolve null quando a mensagem não fecha", () => {
    expect(icuArgumentNames("{name")).toBeNull();
    expect(icuArgumentNames("{a, select, x {sem fim}")).toBeNull();
    expect(icuArgumentNames("{a, select, }")).toBeNull();
  });
});
