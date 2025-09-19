//! Authentication module for SSO flows

use serde::{Deserialize, Serialize};
use tauri::State;
use std::collections::HashMap;
use std::sync::Mutex;
use std::path::PathBuf;
use tauri::api::path::app_local_data_dir;

// User profile structure
#[derive(Serialize, Deserialize, Clone)]
pub struct User {
    pub id: String,
    pub name: String,
    pub email: String,
    pub avatar: Option<String>,
    pub provider: String,
}

// Token storage structure
#[derive(Serialize, Deserialize, Default)]
struct TokenStore {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_at: Option<i64>,
    user: Option<User>,
}

#[derive(Clone)]
pub struct AuthState(Mutex<HashMap<String, TokenStore>>);

impl AuthState {
    pub fn new() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
}

// Provider configuration
#[derive(Serialize, Deserialize)]
struct ProviderConfig {
    auth_url: String,
    client_id: String,
    redirect_uri: String,
    scopes: String,
}

fn get_provider_config(provider: &str) -> Result<ProviderConfig, String> {
    match provider {
        "google" => Ok(ProviderConfig {
            auth_url: "https://accounts.google.com/o/oauth2/v2/auth".to_string(),
            client_id: "YOUR_GOOGLE_CLIENT_ID".to_string(),
            redirect_uri: "namer://auth/callback".to_string(),
            scopes: "openid email profile".to_string(),
        }),
        "github" => Ok(ProviderConfig {
            auth_url: "https://github.com/login/oauth/authorize".to_string(),
            client_id: "YOUR_GITHUB_CLIENT_ID".to_string(),
            redirect_uri: "namer://auth/callback".to_string(),
            scopes: "user:email".to_string(),
        }),
        "facebook" => Ok(ProviderConfig {
            auth_url: "https://www.facebook.com/v20.0/dialog/oauth".to_string(),
            client_id: "YOUR_FACEBOOK_APP_ID".to_string(),
            redirect_uri: "namer://auth/callback".to_string(),
            scopes: "public_profile,email".to_string(),
        }),
        _ => Err(format!("Unsupported provider: {}", provider)),
    }
}

#[tauri::command]
pub async fn initiate_sso_login(
    provider: String,
    state: tauri::State<AuthState>,
) -> Result<String, String> {
    // Generate state parameter for CSRF protection
    let state_param = uuid::Uuid::new_v4().to_string();
    
    // Store state in memory for validation
    {
        let mut auth_state = state.0.lock().unwrap();
        auth_state.insert(state_param.clone(), TokenStore::default());
    }

    let config = get_provider_config(&provider)
        .map_err(|e| format!("Failed to get provider config: {}", e))?;

    // Generate PKCE code challenge (simplified)
    let code_verifier = uuid::Uuid::new_v4().to_string();
    let code_challenge = base64::encode(code_verifier.as_bytes());
    
    // Build authorization URL
    let auth_url = format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256",
        config.auth_url, config.client_id, config.redirect_uri, config.scopes, state_param, code_challenge
    );

    // Open system browser (in real implementation)
    #[cfg(not(target_arch = "wasm32"))]
    {
        use tauri_plugin_opener::Open;
        let url = tauri::api::url::Url::parse(&auth_url)
            .map_err(|e| format!("Invalid auth URL: {}", e))?;
        tauri::async_runtime::spawn(async move {
            if let Err(e) = tauri::api::shell::open(&url.to_string(), None, None).await {
                eprintln!("Failed to open browser: {}", e);
            }
        });
    }

    // For mock/simplified mode, just return success
    Ok(format!("SSO login initiated for {}. State: {}", provider, state_param))
}

#[tauri::command]
pub async fn handle_sso_callback(
    code: String,
    state: String,
    provider: String,
    received_state: String,
    state: tauri::State<AuthState>,
) -> Result<User, String> {
    // Validate state parameter
    if state != received_state {
        return Err("State parameter mismatch".to_string());
    }

    // Mock token exchange (in real implementation, this would call token endpoint)
    let access_token = format!("mock_access_token_{}", uuid::Uuid::new_v4());
    let refresh_token = format!("mock_refresh_token_{}", uuid::Uuid::new_v4());
    
    // Mock user profile based on provider
    let user = match provider.as_str() {
        "google" => User {
            id: format!("google_{}", uuid::Uuid::new_v4()),
            name: "Mock Google User".to_string(),
            email: "mock.user@gmail.com".to_string(),
            avatar: Some("https://via.placeholder.com/40?text=GU".to_string()),
            provider: provider.clone(),
        },
        "github" => User {
            id: format!("github_{}", uuid::Uuid::new_v4()),
            name: "Mock GitHub User".to_string(),
            email: "mock.user@github.com".to_string(),
            avatar: Some("https://via.placeholder.com/40?text=GH".to_string()),
            provider: provider.clone(),
        },
        "facebook" => User {
            id: format!("facebook_{}", uuid::Uuid::new_v4()),
            name: "Mock Facebook User".to_string(),
            email: "mock.user@facebook.com".to_string(),
            avatar: Some("https://via.placeholder.com/40?text=FB".to_string()),
            provider: provider.clone(),
        },
        _ => return Err("Unsupported provider".to_string()),
    };

    // Store tokens (simplified - in real app, use secure storage)
    {
        let mut auth_state = state.0.lock().unwrap();
        if let Some(token_store) = auth_state.get_mut(&state) {
            token_store.access_token = Some(access_token);
            token_store.refresh_token = Some(refresh_token);
            token_store.user = Some(user.clone());
            token_store.expires_at = Some(chrono::Utc::now().timestamp() + 3600);
        }
    }

    // Save to local file for persistence
    save_tokens_to_file(&provider, &TokenStore {
        access_token: Some(access_token),
        refresh_token: Some(refresh_token),
        user: Some(user.clone()),
        expires_at: Some(chrono::Utc::now().timestamp() + 3600),
    }).await;

    Ok(user)
}

#[tauri::command]
pub async fn get_user_profile(
    provider: Option<String>,
    state: tauri::State<AuthState>,
) -> Result<Option<User>, String> {
    if let Some(provider) = provider {
        // Try to load from file first
        if let Ok(token_store) = load_tokens_from_file(&provider).await {
            if let Some(user) = token_store.user {
                if token_store.access_token.is_some() && 
                   token_store.expires_at.map_or(true, |expires| chrono::Utc::now().timestamp() < expires) {
                    return Ok(Some(user));
                }
            }
        }
        
        // Fallback to in-memory state
        let auth_state = state.0.lock().unwrap();
        if let Some(token_store) = auth_state.get(&provider) {
            return Ok(token_store.user.clone());
        }
    }
    
    Ok(None)
}

#[tauri::command]
pub async fn logout(
    provider: Option<String>,
    state: tauri::State<AuthState>,
) -> Result<(), String> {
    if let Some(provider) = provider {
        // Clear in-memory state
        {
            let mut auth_state = state.0.lock().unwrap();
            auth_state.remove(&provider);
        }
        
        // Clear file storage
        if let Some(data_dir) = app_local_data_dir(&state.0) {
            let token_path = data_dir.join(format!("auth_{}.json", provider));
            if token_path.exists() {
                #[cfg(not(target_arch = "wasm32"))]
                std::fs::remove_file(token_path).map_err(|e| e.to_string())?;
            }
        }
    }
    
    Ok(())
}

// Helper functions for token persistence
async fn save_tokens_to_file(provider: &str, token_store: &TokenStore) -> Result<(), String> {
    if let Some(data_dir) = app_local_data_dir(None) {
        let token_path = data_dir.join(format!("auth_{}.json", provider));
        let content = serde_json::to_string_pretty(token_store)
            .map_err(|e| format!("Failed to serialize tokens: {}", e))?;
        
        #[cfg(not(target_arch = "wasm32"))]
        std::fs::create_dir_all(data_dir.as_path())
            .map_err(|e| format!("Failed to create data dir: {}", e))?;
        
        #[cfg(not(target_arch = "wasm32"))]
        std::fs::write(token_path, content)
            .map_err(|e| format!("Failed to write tokens: {}", e))?;
    }
    Ok(())
}

async fn load_tokens_from_file(provider: &str) -> Result<TokenStore, String> {
    if let Some(data_dir) = app_local_data_dir(None) {
        let token_path = data_dir.join(format!("auth_{}.json", provider));
        if token_path.exists() {
            let content = #[cfg(not(target_arch = "wasm32"))]
                std::fs::read_to_string(token_path)
                    .map_err(|e| format!("Failed to read tokens: {}", e))?;
            
            let token_store: TokenStore = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to deserialize tokens: {}", e))?;
            return Ok(token_store);
        }
    }
    Ok(TokenStore::default())
}