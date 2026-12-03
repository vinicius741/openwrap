use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::PathBuf;

use crate::errors::AppError;

const FLUSH_EVERY_LINES: usize = 100;

pub struct BufferedWriter {
    writer: BufWriter<File>,
    lines_since_flush: usize,
    immediate_flush: bool,
}

impl BufferedWriter {
    pub fn new(path: PathBuf, immediate_flush: bool) -> Result<Self, AppError> {
        let file = OpenOptions::new().create(true).append(true).open(&path)?;

        Ok(Self {
            writer: BufWriter::new(file),
            lines_since_flush: 0,
            immediate_flush,
        })
    }

    pub fn write_line(&mut self, line: &str) -> Result<(), AppError> {
        writeln!(self.writer, "{}", line)?;

        self.lines_since_flush += 1;

        if self.immediate_flush || self.lines_since_flush >= FLUSH_EVERY_LINES {
            self.flush()?;
            self.lines_since_flush = 0;
        }

        Ok(())
    }

    pub fn flush(&mut self) -> Result<(), AppError> {
        self.writer.flush()?;
        Ok(())
    }

    pub fn set_immediate_flush(&mut self, immediate: bool) {
        self.immediate_flush = immediate;
    }
}

impl Drop for BufferedWriter {
    fn drop(&mut self) {
        let _ = self.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn buffered_writer_creates_file() {
        let temp_dir = TempDir::new().unwrap();
        let path = temp_dir.path().join("test.log");

        let _writer = BufferedWriter::new(path.clone(), false).unwrap();
        assert!(path.exists());
    }

    #[test]
    fn buffered_writer_writes_lines() {
        let temp_dir = TempDir::new().unwrap();
        let path = temp_dir.path().join("test.log");

        let mut writer = BufferedWriter::new(path.clone(), true).unwrap();
        writer.write_line("Line 1").unwrap();
        writer.write_line("Line 2").unwrap();
        writer.write_line("Line 3").unwrap();

        drop(writer);

        let content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("Line 1"));
        assert!(content.contains("Line 2"));
        assert!(content.contains("Line 3"));
    }

    #[test]
    fn buffered_writer_immediate_flush() {
        let temp_dir = TempDir::new().unwrap();
        let path = temp_dir.path().join("test.log");

        let mut writer = BufferedWriter::new(path.clone(), true).unwrap();
        writer.write_line("Test line").unwrap();

        let content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("Test line"));
    }

    #[test]
    fn buffered_writer_appends() {
        let temp_dir = TempDir::new().unwrap();
        let path = temp_dir.path().join("test.log");

        {
            let mut writer = BufferedWriter::new(path.clone(), true).unwrap();
            writer.write_line("First batch").unwrap();
        }

        {
            let mut writer = BufferedWriter::new(path.clone(), true).unwrap();
            writer.write_line("Second batch").unwrap();
        }

        let content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("First batch"));
        assert!(content.contains("Second batch"));
    }
}
