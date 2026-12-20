/// Stateful streaming splitter that separates inline `<think>...</think>` blocks into
/// reasoning deltas vs visible text deltas, even when tags span multiple SSE chunks.
#[derive(Debug, Default)]
pub struct ThinkTagSplitter {
    in_think: bool,
    pending: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SplitEvent {
    Text(String),
    Reasoning(String),
}

impl ThinkTagSplitter {
    pub fn push(&mut self, chunk: &str) -> Vec<SplitEvent> {
        self.pending.push_str(chunk);
        let mut events = Vec::new();

        loop {
            if !self.in_think {
                if let Some(pos) = self.pending.find("<think>") {
                    if pos > 0 {
                        events.push(SplitEvent::Text(self.pending[..pos].to_string()));
                    }
                    self.pending.drain(..pos + "<think>".len());
                    self.in_think = true;
                    continue;
                }
                let keep = partial_suffix_len(&self.pending, "<think>");
                let emit_len = self.pending.len().saturating_sub(keep);
                if emit_len > 0 {
                    events.push(SplitEvent::Text(self.pending[..emit_len].to_string()));
                    self.pending.drain(..emit_len);
                }
                break;
            } else {
                if let Some(pos) = self.pending.find("</think>") {
                    if pos > 0 {
                        events.push(SplitEvent::Reasoning(self.pending[..pos].to_string()));
                    }
                    self.pending.drain(..pos + "</think>".len());
                    self.in_think = false;
                    continue;
                }
                let keep = partial_suffix_len(&self.pending, "</think>");
                let emit_len = self.pending.len().saturating_sub(keep);
                if emit_len > 0 {
                    events.push(SplitEvent::Reasoning(self.pending[..emit_len].to_string()));
                    self.pending.drain(..emit_len);
                }
                break;
            }
        }

        events
    }

    pub fn finish(&mut self) -> Vec<SplitEvent> {
        if self.pending.is_empty() {
            return Vec::new();
        }
        let rest = std::mem::take(&mut self.pending);
        if self.in_think {
            vec![SplitEvent::Reasoning(rest)]
        } else {
            vec![SplitEvent::Text(rest)]
        }
    }
}

fn partial_suffix_len(buf: &str, tag: &str) -> usize {
    let max_check = buf.len().min(tag.len().saturating_sub(1));
    for len in (1..=max_check).rev() {
        if buf.is_char_boundary(buf.len() - len) && buf.ends_with(&tag[..len]) {
            return len;
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_think_tags_across_chunk_boundaries() {
        let mut s = ThinkTagSplitter::default();
        let mut all = Vec::new();
        for piece in ["<thi", "nk>step 1 ", "step 2</th", "ink>Final answer!"] {
            all.extend(s.push(piece));
        }
        all.extend(s.finish());

        let reasoning: String = all
            .iter()
            .filter_map(|e| match e {
                SplitEvent::Reasoning(r) => Some(r.as_str()),
                _ => None,
            })
            .collect();
        let text: String = all
            .iter()
            .filter_map(|e| match e {
                SplitEvent::Text(t) => Some(t.as_str()),
                _ => None,
            })
            .collect();

        assert_eq!(reasoning, "step 1 step 2");
        assert_eq!(text, "Final answer!");
    }
}
