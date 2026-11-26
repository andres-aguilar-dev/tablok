//! Análisis liviano del SQL del editor: separar sentencias y saber si es un SELECT
//! (para paginarlo en el servidor) o un script (se ejecuta tal cual).

use crate::model::Engine;

/// Caracteres "de código" con su posición: lo que está dentro de strings, identificadores
/// entre comillas y comentarios se reemplaza por un espacio.
fn code_chars(sql: &str, engine: Engine) -> Vec<(usize, char)> {
    let chars: Vec<(usize, char)> = sql.char_indices().collect();
    let len = chars.len();
    let at = |i: usize| chars.get(i).map(|&(_, c)| c);
    let mut out = Vec::with_capacity(len);
    let mut i = 0;

    while i < len {
        let (pos, c) = chars[i];
        match c {
            '-' if at(i + 1) == Some('-') => {
                while i < len && chars[i].1 != '\n' {
                    i += 1;
                }
                out.push((pos, ' '));
            }
            '/' if at(i + 1) == Some('*') => {
                // Los dos motores aceptan comentarios anidados
                let mut depth = 1;
                i += 2;
                while i < len && depth > 0 {
                    match (chars[i].1, at(i + 1)) {
                        ('/', Some('*')) => {
                            depth += 1;
                            i += 2;
                        }
                        ('*', Some('/')) => {
                            depth -= 1;
                            i += 2;
                        }
                        _ => i += 1,
                    }
                }
                out.push((pos, ' '));
            }
            '\'' | '"' => {
                i = skip_quoted(&chars, i, c, c);
                out.push((pos, ' '));
            }
            '[' if engine == Engine::Sqlserver => {
                i = skip_quoted(&chars, i, '[', ']');
                out.push((pos, ' '));
            }
            '$' if engine == Engine::Postgres => match dollar_tag(&chars, i) {
                Some(tag) => {
                    i = skip_dollar(&chars, i + tag.len(), &tag);
                    out.push((pos, ' '));
                }
                None => {
                    out.push((pos, c));
                    i += 1;
                }
            },
            _ => {
                out.push((pos, c));
                i += 1;
            }
        }
    }
    out
}

/// Salta un literal que abre con `open` y cierra con `close` (el cierre doble es un escape). Devuelve el índice siguiente.
fn skip_quoted(chars: &[(usize, char)], start: usize, _open: char, close: char) -> usize {
    let mut i = start + 1;
    while i < chars.len() {
        if chars[i].1 == close {
            if chars.get(i + 1).map(|&(_, c)| c) == Some(close) {
                i += 2;
                continue;
            }
            return i + 1;
        }
        i += 1;
    }
    i
}

/// `$tag$` de Postgres (el tag puede ser vacío: `$$`)
fn dollar_tag(chars: &[(usize, char)], start: usize) -> Option<String> {
    let mut tag = String::from("$");
    let mut i = start + 1;
    while let Some(&(_, c)) = chars.get(i) {
        if c == '$' {
            tag.push('$');
            return Some(tag);
        }
        let valid = c == '_' || c.is_alphabetic() || (c.is_ascii_digit() && tag.len() > 1);
        if !valid {
            return None;
        }
        tag.push(c);
        i += 1;
    }
    None
}

fn skip_dollar(chars: &[(usize, char)], start: usize, tag: &str) -> usize {
    let tag: Vec<char> = tag.chars().collect();
    let mut i = start;
    while i < chars.len() {
        if chars[i..].iter().take(tag.len()).map(|&(_, c)| c).eq(tag.iter().copied()) {
            return i + tag.len();
        }
        i += 1;
    }
    i
}

/// Separa el texto en sentencias por `;` (sin contar los de strings o comentarios).
/// Descarta las que solo tienen espacios o comentarios.
pub fn split_statements(sql: &str, engine: Engine) -> Vec<String> {
    let mut statements = Vec::new();
    let mut start = 0;
    let mut has_code = false;

    for (pos, c) in code_chars(sql, engine) {
        if c == ';' {
            if has_code {
                statements.push(sql[start..pos].trim().to_string());
            }
            start = pos + 1;
            has_code = false;
        } else if !c.is_whitespace() {
            has_code = true;
        }
    }
    if has_code {
        statements.push(sql[start..].trim().to_string());
    }
    statements
}

/// Palabras clave (en mayúsculas) que están fuera de paréntesis
fn top_level_words(statement: &str, engine: Engine) -> Vec<String> {
    let mut words = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();

    for (_, c) in code_chars(statement, engine) {
        if c.is_alphanumeric() || c == '_' {
            if depth == 0 {
                current.push(c.to_ascii_uppercase());
            }
            continue;
        }
        if !current.is_empty() {
            words.push(std::mem::take(&mut current));
        }
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

/// Es una consulta de lectura que se puede paginar en el servidor
pub fn is_select(statement: &str, engine: Engine) -> bool {
    let words = top_level_words(statement, engine);
    let Some(first) = words.first() else { return false };
    let main = match first.as_str() {
        // En un WITH manda la primera sentencia principal después de los CTE
        "WITH" => words
            .iter()
            .skip(1)
            .find(|w| matches!(w.as_str(), "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "MERGE" | "VALUES" | "TABLE"))
            .map(String::as_str),
        other => Some(other),
    };
    let readable = match (main, engine) {
        (Some("SELECT"), _) => true,
        (Some("VALUES" | "TABLE"), Engine::Postgres) => true,
        _ => false,
    };
    // SELECT ... INTO crea una tabla
    readable && !words.iter().any(|w| w == "INTO")
}

/// Primera palabra de la sentencia (para decidir cómo ejecutar un script en SQL Server)
pub fn first_word(statement: &str, engine: Engine) -> String {
    top_level_words(statement, engine).into_iter().next().unwrap_or_default()
}

/// Separa un script de SQL Server por líneas `GO` (separador de lotes de SSMS)
pub fn split_go_batches(sql: &str) -> Vec<String> {
    let mut batches = Vec::new();
    let mut current = String::new();
    for line in sql.lines() {
        if line.trim().eq_ignore_ascii_case("go") {
            if !current.trim().is_empty() {
                batches.push(std::mem::take(&mut current));
            }
            current.clear();
        } else {
            current.push_str(line);
            current.push('\n');
        }
    }
    if !current.trim().is_empty() {
        batches.push(current);
    }
    batches
}

pub fn quote_ident(name: &str, engine: Engine) -> String {
    match engine {
        Engine::Postgres => format!("\"{}\"", name.replace('"', "\"\"")),
        Engine::Sqlserver => format!("[{}]", name.replace(']', "]]")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PG: Engine = Engine::Postgres;
    const MS: Engine = Engine::Sqlserver;

    #[test]
    fn splits_ignoring_strings_and_comments() {
        let sql = "select ';' as a; -- comentario; con punto y coma\nselect $$x;y$$; /* a; b */ ;";
        assert_eq!(split_statements(sql, PG), vec!["select ';' as a", "-- comentario; con punto y coma\nselect $$x;y$$"]);
        assert_eq!(split_statements("select [a;b] from t", MS), vec!["select [a;b] from t"]);
        assert!(split_statements("  -- nada\n ; ", PG).is_empty());
    }

    #[test]
    fn detects_selects() {
        assert!(is_select("SELECT * FROM users", PG));
        assert!(is_select("with x as (delete from t returning *) select * from x", PG));
        assert!(is_select("(select 1)", PG) == false);
        assert!(!is_select("with x as (select 1) delete from t", PG));
        assert!(!is_select("select * into nueva from t", MS));
        assert!(!is_select("update t set a = (select 1)", MS));
        assert!(is_select("values (1), (2)", PG));
        assert!(!is_select("values (1)", MS));
        assert!(is_select("select 'into' from t", PG));
    }

    #[test]
    fn splits_go_batches() {
        let batches = split_go_batches("create table a(x int)\nGO\n  go  \nselect 1\n");
        assert_eq!(batches.len(), 2);
    }
}
