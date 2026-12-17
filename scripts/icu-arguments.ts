// Nomes dos argumentos de uma mensagem ICU: {nome}, {n, plural, ...}, {x, select, ...}, {d, date, ...}.
// Lê a estrutura da mensagem, então o texto de um ramo ({acao, select, envio {contraproposta}})
// não é confundido com um argumento, mesmo quando é uma palavra só.
// Devolve null quando a mensagem não é ICU que dê para ler; quem chama decide o que fazer
// (o verificador de mensagens volta à regra antiga, por expressão regular).
export function icuArgumentNames(message: string): string[] | null {
  const names = new Set<string>();
  const n = message.length;
  let i = 0;

  const at = (index: number) => message.charAt(index);
  const skipSpace = () => {
    while (i < n && /\s/.test(at(i))) i++;
  };
  const readToken = () => {
    const start = i;
    while (i < n && !/[\s,{}]/.test(at(i))) i++;
    return message.slice(start, i);
  };

  // Texto até o fim da mensagem (nested = false) ou até o "}" que fecha o ramo (nested = true),
  // sem consumir esse "}". Apóstrofo antes de { ou } abre um trecho literal (regra do ICU).
  const parseText = (nested: boolean): boolean => {
    while (i < n) {
      const ch = at(i);
      if (ch === "'") {
        const next = at(i + 1);
        if (next === "'") {
          i += 2;
          continue;
        }
        if (next === "{" || next === "}") {
          let j = i + 1;
          while (j < n) {
            if (at(j) === "'") {
              if (at(j + 1) === "'") {
                j += 2;
                continue;
              }
              break;
            }
            j++;
          }
          i = j + 1;
          continue;
        }
        i++;
        continue;
      }
      if (ch === "{") {
        i++;
        if (!parseArgument()) return false;
        continue;
      }
      if (ch === "}") return nested;
      i++;
    }
    return !nested;
  };

  const parseArgument = (): boolean => {
    skipSpace();
    const name = readToken();
    if (!/^[A-Za-z0-9_]+$/.test(name)) return false;
    names.add(name);
    skipSpace();
    if (at(i) === "}") {
      i++;
      return true;
    }
    if (at(i) !== ",") return false;
    i++;
    skipSpace();
    const type = readToken();
    skipSpace();
    if (at(i) === "}") {
      i++;
      return true;
    }
    if (at(i) !== ",") return false;
    i++;
    if (type === "select" || type === "plural" || type === "selectordinal") {
      skipSpace();
      let branches = 0;
      while (i < n && at(i) !== "}") {
        const key = readToken();
        if (!key) return false;
        skipSpace();
        if (key.startsWith("offset:")) continue;
        if (at(i) !== "{") return false;
        i++;
        if (!parseText(true)) return false;
        i++; // o "}" que fecha o ramo
        branches++;
        skipSpace();
      }
      if (at(i) !== "}" || branches === 0) return false;
      i++;
      return true;
    }
    // number, date, time: o estilo vai até o "}" que fecha o argumento.
    let depth = 0;
    while (i < n) {
      const ch = at(i);
      if (ch === "{") depth++;
      else if (ch === "}") {
        if (depth === 0) {
          i++;
          return true;
        }
        depth--;
      }
      i++;
    }
    return false;
  };

  if (!parseText(false)) return null;
  return [...names];
}
