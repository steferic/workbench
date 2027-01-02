mod api_key;
pub mod emulator;
mod manager;
pub mod memory;
mod output;
pub mod proc_identity;
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(crate) mod process_tree;

pub use manager::{sanitize_std_command_env, PtyHandle, PtyManager, Resume, SessionSpawnConfig};
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub use process_tree::ENV_OWNER;

#[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
mod cleanup_tests;
