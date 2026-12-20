/// Incremental Server-Sent Events (SSE) frame decoder handling `\r\n` and `\n` delimiters.
#[derive(Debug, Default)]
pub struct SseDecoder {
    buf: String,
}

#[derive(Debug, Clone)]
pub struct SseEvent {
    pub event: Option<String>,
    pub data: String,
}

impl SseDecoder {
    pub fn push_bytes(&mut self, bytes: &[u8]) -> Vec<SseEvent> {
        let text = String::from_utf8_lossy(bytes);
        self.buf.push_str(&text.replace("\r\n", "\n"));

        let mut events = Vec::new();
        while let Some(sep) = self.buf.find("\n\n") {
            let block = self.buf[..sep].to_string();
            self.buf.drain(..sep + 2);
            if let Some(ev) = parse_block(&block) {
                events.push(ev);
            }
        }
        events
    }

    pub fn finish(&mut self) -> Vec<SseEvent> {
        let rem = std::mem::take(&mut self.buf);
        if rem.trim().is_empty() {
            return Vec::new();
        }
        parse_block(&rem).into_iter().collect()
    }
}

fn parse_block(block: &str) -> Option<SseEvent> {
    let mut event_name = None;
    let mut data_lines = Vec::new();

    for line in block.lines() {
        if line.starts_with(':') || line.trim().is_empty() {
            continue;
        }
        if let Some(ev) = line.strip_prefix("event:") {
            event_name = Some(ev.trim().to_string());
        } else if let Some(d) = line.strip_prefix("data:") {
            data_lines.push(d.strip_prefix(' ').unwrap_or(d).to_string());
        }
    }

    if data_lines.is_empty() {
        None
    } else {
        Some(SseEvent {
            event: event_name,
            data: data_lines.join("\n"),
        })
    }
}
