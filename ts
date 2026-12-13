#!/usr/bin/env bash
# ==============================================================================
# ts - Tmux Sessionizer
# 
# A fzf-powered tmux session manager and multi-window session creator.
# ==============================================================================

set -eo pipefail

# Ensure standard user paths are available
export PATH="$HOME/.local/bin:/usr/local/bin:$PATH"

# Resolve absolute path of this script
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_PATH="${SCRIPT_DIR}/$(basename "${BASH_SOURCE[0]}")"

# ------------------------------------------------------------------------------
# Dependency Verification
# ------------------------------------------------------------------------------
check_dependencies() {
    local missing=()
    if ! command -v tmux >/dev/null 2>&1; then
        missing+=("tmux")
    fi
    if ! command -v fzf >/dev/null 2>&1; then
        missing+=("fzf")
    fi
    if [[ ${#missing[@]} -gt 0 ]]; then
        echo -e "\033[1;31mError: Missing required tool(s): ${missing[*]}\033[0m" >&2
        echo "Please install them via your package manager (e.g., sudo zypper install tmux fzf)." >&2
        exit 1
    fi
}

# ------------------------------------------------------------------------------
# Random Name Generator ("hungry-hyppo", etc.)
# ------------------------------------------------------------------------------
generate_random_name() {
    local adjectives=(
        "hungry" "clever" "sleepy" "swift" "cosmic" "mighty" "curious" "funky"
        "jolly" "brave" "snappy" "wise" "fuzzy" "silent" "wild" "chill"
        "dizzy" "bold" "bouncy" "sneaky" "lucky" "crazy" "dancing" "epic"
        "roaring" "gentle" "speedy" "frosty" "golden" "happy" "hyper" "magic"
        "neon" "noble" "quiet" "rapid" "rusty" "shiny" "stellar" "super"
        "tidy" "vibrant" "warm" "zesty" "bright" "calm" "eager" "fancy"
        "flying" "funny" "quirky" "fluffy" "groovy" "clumsy" "zippy"
    )

    local animals=(
        "hippo" "hyppo" "badger" "falcon" "otter" "monkey" "giraffe" "bear"
        "turtle" "owl" "wombat" "panther" "cheetah" "penguin" "dingo" "beaver"
        "snake" "lemur" "coyote" "dolphin" "eagle" "rhino" "fox" "panda"
        "koala" "lion" "tiger" "wolf" "hawk" "hedgehog" "jaguar" "kangaroo"
        "lynx" "moose" "narwhal" "octopus" "platypus" "quokka" "rabbit" "sloth"
        "toucan" "walrus" "yak" "zebra" "dragon" "raccoon" "llama" "bison"
    )

    local adj="${adjectives[RANDOM % ${#adjectives[@]}]}"
    local animal="${animals[RANDOM % ${#animals[@]}]}"
    local name="${adj}-${animal}"

    # Ensure uniqueness if session already exists
    while tmux has-session -t "$name" 2>/dev/null; do
        name="${adj}-${animal}-$(( RANDOM % 900 + 100 ))"
    done

    echo "$name"
}

# ------------------------------------------------------------------------------
# Directory Listing for Session Creation
# ------------------------------------------------------------------------------
get_directories() {
    local dev="$HOME/Development"
    local dirs=()

    # The scripts directory itself is a project
    [[ -d "$dev/scripts" ]] && dirs+=("$dev/scripts")

    # The citadel directory itself is a project, as are its subdirectories
    [[ -d "$dev/citadel" ]] && dirs+=("$dev/citadel")

    # Subdirectories directly under citadel, gamedev and mcps (excluding hidden)
    local root
    for root in "$dev/citadel" "$dev/gamedev" "$dev/mcps"; do
        [[ -d "$root" ]] || continue
        while IFS= read -r d; do
            [[ -n "$d" ]] && dirs+=("$d")
        done < <(find "$root" -mindepth 1 -maxdepth 1 -type d ! -name ".*" 2>/dev/null | sort)
    done

    # Output formatted with ~
    for d in "${dirs[@]}"; do
        echo "${d/#"$HOME"/\~}"
    done
}

# ------------------------------------------------------------------------------
# Preview Handlers (called internally by fzf --preview)
# ------------------------------------------------------------------------------
preview_dir() {
    local dir_input="$1"
    local full_path="${dir_input/#\~/$HOME}"

    if [[ ! -d "$full_path" ]]; then
        echo -e "\033[31mDirectory not found:\033[0m $dir_input"
        return 0
    fi

    printf "\033[1;34m╔══════════════════════════════════════════════════════════════╗\033[0m\n"
    printf "\033[1;34m║\033[0m  \033[1;37mDirectory: %-49s\033[0m\033[1;34m║\033[0m\n" "$dir_input"
    printf "\033[1;34m╚══════════════════════════════════════════════════════════════╝\033[0m\n\n"

    if command -v eza >/dev/null 2>&1; then
        eza -la --color=always --icons=auto --group-directories-first "$full_path" 2>/dev/null
    else
        ls -la "$full_path"
    fi
}

preview_session() {
    local target="$1"

    # Preview for "+ [Create New Session]"
    if [[ "$target" == "+ [Create New Session]" || "$target" == *"[Create New Session]"* ]]; then
        printf "\033[1;34m╔══════════════════════════════════════════════════════════════╗\033[0m\n"
        printf "\033[1;34m║\033[0m  \033[1;32m+ CREATE NEW TMUX SESSION\033[0m                                   \033[1;34m║\033[0m\n"
        printf "\033[1;34m╚══════════════════════════════════════════════════════════════╝\033[0m\n\n"
        echo -e "Select this option to choose directories from \033[33m~/Development/scripts\033[0m, \033[33mcitadel\033[0m, \033[33mgamedev\033[0m and \033[33mmcps\033[0m."
        echo -e "Each selected directory will become a separate window in the new session.\n"
        echo -e "\033[1;36mWorkflow:\033[0m"
        echo -e "  1. Select 1 or more project directories (use \033[1;33mTAB\033[0m to multi-select)"
        echo -e "  2. Confirm selection with \033[1;33mENTER\033[0m"
        echo -e "  3. Name the session or press ENTER for an auto-generated random name\n"
        echo -e "\033[1;36mShortcuts in this menu:\033[0m"
        echo -e "  \033[1;33mENTER\033[0m   Attach to session / Create new"
        echo -e "  \033[1;33mCTRL-N\033[0m  Create new session"
        echo -e "  \033[1;33mCTRL-X\033[0m  Kill selected session"
        echo -e "  \033[1;33mESC\033[0m     Quit"
        return 0
    fi

    # Target session preview
    if ! tmux has-session -t "$target" 2>/dev/null; then
        echo -e "\033[31mSession '$target' does not exist.\033[0m"
        return 0
    fi

    local created windows attached
    created=$(tmux display-message -p -t "$target" '#{t:session_created}' 2>/dev/null || echo "Unknown")
    windows=$(tmux display-message -p -t "$target" '#{session_windows}' 2>/dev/null || echo "1")
    attached=$(tmux display-message -p -t "$target" '#{?session_attached,attached,not attached}' 2>/dev/null || echo "not attached")

    printf "\033[1;34m╔══════════════════════════════════════════════════════════════╗\033[0m\n"
    printf "\033[1;34m║\033[0m  \033[1;37mSession: %-50s\033[0m\033[1;34m║\033[0m\n" "$target"
    printf "\033[1;34m╚══════════════════════════════════════════════════════════════╝\033[0m\n"
    printf "\033[1;33mCreated:\033[0m   %s\n" "$created"
    printf "\033[1;33mWindows:\033[0m   %s\n" "$windows"
    printf "\033[1;33mStatus:\033[0m    %s\n\n" "$attached"

    printf "\033[1;36m── Windows ────────────────────────────────────────────────────\033[0m\n"
    tmux list-windows -t "$target" -F '  #{window_index}: #{window_name} #{?window_active,(active),} [#{pane_current_path}]' 2>/dev/null | sed "s|$HOME|~|g"
    echo ""

    local pane_content
    pane_content=$(tmux capture-pane -ep -t "$target" 2>/dev/null | sed -e :a -e '/^\n*$/{$d;N;};/\n$/ba')
    if [[ -n "$pane_content" ]]; then
        printf "\033[1;36m── Active Pane Preview ────────────────────────────────────────\033[0m\n"
        echo "$pane_content"
    fi
}

# ------------------------------------------------------------------------------
# Session Attach / Switch
# ------------------------------------------------------------------------------
attach_to_session() {
    local session_name="$1"
    [[ -z "$session_name" ]] && return 1

    if [[ -n "$TMUX" ]]; then
        tmux switch-client -t "$session_name"
    else
        tmux attach-session -t "$session_name"
    fi
}

# ------------------------------------------------------------------------------
# Prompt for Session Name
# ------------------------------------------------------------------------------
prompt_session_name() {
    local default_name="$1"
    local input_name=""

    printf "\033[1;33mEnter session name\033[0m [\033[36m%s\033[0m]: " "$default_name" >&2
    if [[ -c /dev/tty && -r /dev/tty ]]; then
        read -r input_name < /dev/tty || return 1
    else
        read -r input_name || return 1
    fi

    input_name="${input_name:-$default_name}"
    # Sanitize: replace spaces with hyphens, keep valid alphanumeric, dashes, underscores
    input_name=$(echo "$input_name" | tr ' ' '-' | tr -cd '[:alnum:]-_')
    input_name="${input_name:-$default_name}"
    echo "$input_name"
}

# ------------------------------------------------------------------------------
# Create New Session Flow
# ------------------------------------------------------------------------------
create_new_session() {
    local dir_list
    dir_list=$(get_directories)

    if [[ -z "$dir_list" ]]; then
        echo -e "\033[31mNo directories found under ~/Development/{scripts,citadel,gamedev,mcps}.\033[0m" >&2
        return 1
    fi

    # Launch fzf in multi-select mode with 2-panel preview using eza
    local selected
    selected=$(echo "$dir_list" | fzf \
        --multi \
        --height=100% \
        --reverse \
        --prompt="Select directories > " \
        --header="TAB: toggle select | SHIFT-TAB: unselect | ENTER: confirm | ESC: back" \
        --preview="\"$SCRIPT_PATH\" --preview-dir {}" \
        --preview-window="right:60%:border-left") || return 1

    if [[ -z "$selected" ]]; then
        return 1
    fi

    # Parse selected lines into array
    local selected_dirs=()
    while IFS= read -r line; do
        [[ -n "$line" ]] && selected_dirs+=("$line")
    done <<< "$selected"

    if [[ ${#selected_dirs[@]} -eq 0 ]]; then
        return 1
    fi

    # Deduplicate while preserving order
    local unique_dirs=()
    for d in "${selected_dirs[@]}"; do
        local already=false
        for u in "${unique_dirs[@]}"; do
            if [[ "$u" == "$d" ]]; then
                already=true
                break
            fi
        done
        if ! $already; then
            unique_dirs+=("$d")
        fi
    done

    # Display selection summary
    echo ""
    echo -e "\033[1;34mSelected directories for windows:\033[0m"
    for d in "${unique_dirs[@]}"; do
        local abs_d="${d/#\~/$HOME}"
        echo -e "  \033[32m•\033[0m $d \033[90m(window: $(basename "$abs_d"))\033[0m"
    done
    echo ""

    # Prompt for session name with random default
    local default_name
    default_name=$(generate_random_name)

    local session_name
    session_name=$(prompt_session_name "$default_name") || return 1

    # Check for name collision
    while tmux has-session -t "$session_name" 2>/dev/null; do
        echo -e "\033[33mSession '$session_name' already exists.\033[0m" >&2
        default_name=$(generate_random_name)
        session_name=$(prompt_session_name "$default_name") || return 1
    done

    echo -e "\033[1;32mCreating tmux session '$session_name'...\033[0m"

    # Create session with the first directory
    local first=true
    for d in "${unique_dirs[@]}"; do
        local abs_d="${d/#\~/$HOME}"
        local win_name
        win_name="$(basename "$abs_d")"

        if $first; then
            tmux new-session -d -s "$session_name" -c "$abs_d" -n "$win_name"
            first=false
        else
            tmux new-window -t "$session_name:" -c "$abs_d" -n "$win_name"
        fi
    done

    # Select the first window
    tmux select-window -t "$session_name:^"

    # Attach or switch to the new session
    attach_to_session "$session_name"
    return 0
}

# ------------------------------------------------------------------------------
# Session Listing Flow
# ------------------------------------------------------------------------------
list_sessions_menu() {
    while true; do
        # Build items list
        local items=()
        items+=($'+ [Create New Session]\tCreate a new session from ~/Development directories')

        if tmux list-sessions >/dev/null 2>&1; then
            while IFS= read -r line; do
                [[ -n "$line" ]] && items+=("$line")
            done < <(tmux list-sessions -F "#{session_name}"$'\t'"(#{session_windows} windows) #{?session_attached,[attached],}" 2>/dev/null)
        fi

        local fzf_input
        fzf_input=$(printf '%s\n' "${items[@]}")

        # Run fzf with 2-panel preview
        local fzf_output
        fzf_output=$(echo "$fzf_input" | fzf \
            --delimiter=$'\t' \
            --with-nth=1,2 \
            --expect=ctrl-n,ctrl-x,ctrl-d \
            --height=100% \
            --reverse \
            --prompt="Tmux Sessions > " \
            --header="ENTER: attach/select | CTRL-N: new session | CTRL-X: kill session | ESC: quit" \
            --preview="\"$SCRIPT_PATH\" --preview-session {1}" \
            --preview-window="right:60%:border-left") || exit 0

        # Parse key and selection from fzf --expect output
        local key="" selection=""
        {
            IFS= read -r key
            IFS= read -r selection
        } <<< "$fzf_output"

        local target
        target=$(echo "$selection" | cut -f1)

        # Handle CTRL-N or selection of "+ [Create New Session]"
        if [[ "$key" == "ctrl-n" || "$target" == "+ [Create New Session]" ]]; then
            if create_new_session; then
                exit 0
            else
                continue
            fi
        fi

        # Handle CTRL-X / CTRL-D (Kill session)
        if [[ "$key" == "ctrl-x" || "$key" == "ctrl-d" ]]; then
            if [[ -z "$target" || "$target" == "+ [Create New Session]" ]]; then
                continue
            fi

            echo ""
            read -r -n 1 -p "Kill tmux session '$target'? [y/N]: " confirm < /dev/tty || true
            echo ""
            if [[ "$confirm" =~ ^[Yy]$ ]]; then
                tmux kill-session -t "$target" 2>/dev/null || true
                echo -e "\033[32mKilled session '$target'.\033[0m"
            fi
            continue
        fi

        # Handle ENTER on existing session
        if [[ -n "$target" && "$target" != "+ [Create New Session]" ]]; then
            attach_to_session "$target"
            exit 0
        fi

        # If nothing selected, exit
        if [[ -z "$target" ]]; then
            exit 0
        fi
    done
}

# ------------------------------------------------------------------------------
# Entry Point
# ------------------------------------------------------------------------------
main() {
    # Internal preview handlers for fzf
    if [[ "$1" == "--preview-dir" ]]; then
        preview_dir "$2"
        exit 0
    fi

    if [[ "$1" == "--preview-session" ]]; then
        preview_session "$2"
        exit 0
    fi

    if [[ "$1" == "--help" || "$1" == "-h" ]]; then
        cat << 'EOF'
ts - Tmux Sessionizer

Usage:
  ts               Interactive session manager and session creator
  ts --help        Show this help message

Features:
  • Two-panel fzf interface with real-time previews
  • Preview active tmux sessions (windows, directories, active pane buffer)
  • Preview project directories with eza in list mode
  • Multi-directory selection creates a window for each selected folder
  • Automatic random session names (e.g. 'hungry-hyppo') with custom override
  • Attach to or switch between sessions seamlessly
  • Kill sessions with confirmation directly from the list

Keybindings in Sessions view:
  ENTER            Attach to selected session / Open new session creator
  CTRL-N           Create a new session
  CTRL-X / CTRL-D  Kill selected session
  ESC              Quit

Keybindings in Directory view:
  TAB              Toggle directory selection
  SHIFT-TAB        Deselect directory
  ENTER            Confirm selected directories
  ESC              Back / Cancel
EOF
        exit 0
    fi

    check_dependencies

    # If no tmux server or no sessions exist, launch create session immediately
    if ! tmux list-sessions >/dev/null 2>&1; then
        echo -e "\033[1;36mNo active tmux sessions found. Creating a new session...\033[0m"
        create_new_session || exit 0
        exit 0
    fi

    # Otherwise show the sessions list
    list_sessions_menu
}

if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
    main "$@"
fi
