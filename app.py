import os
import sys
import csv
from flask import Flask, render_template, request, jsonify, send_from_directory, send_file, Response
from werkzeug.utils import secure_filename

# Support both local dev and serverless environment (Vercel) paths
BASE_DIR = os.environ.get('ANNOTATOR_BASE_DIR', os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.environ.get('ANNOTATOR_DATA_DIR', os.path.dirname(os.path.abspath(__file__)))

app = Flask(
    __name__,
    template_folder=os.path.join(BASE_DIR, 'templates'),
    static_folder=os.path.join(BASE_DIR, 'static')
)

AUDIO_FOLDER = os.path.join(DATA_DIR, 'static', 'audio')
CSV_FILE = os.path.join(DATA_DIR, 'annotations.csv')
MOTIF_CSV_FILE = os.path.join(DATA_DIR, 'motif_annotations.csv')
EMOTION_CSV_FILE = os.path.join(DATA_DIR, 'emotion_annotations.csv')

# Ensure directories exist
os.makedirs(AUDIO_FOLDER, exist_ok=True)

# Initialize CSV files with headers if they don't exist
if not os.path.exists(CSV_FILE):
    with open(CSV_FILE, 'w', newline='', encoding='utf-8-sig') as f:
        writer = csv.writer(f)
        writer.writerow([
            'தேதி', 'வருடம்', 'தொடக்க நேரம்', 'முடிவு நேரம்', 'பெயர்', 
            'தாளம்', 'காலம்', 'ராகம்', 'மொழி', 'பண்', 'கருவிகள்', 
            'பாடல் வகை', 'ஆலாபனை', 'ஆலாபனை தொடக்கம்', 'ஆலாபனை முடிவு', 
            'நிரவல்', 'நிரவல் தொடக்கம்', 'நிரவல் முடிவு', 'கல்பனாஸ்வரம்', 
            'கல்பனாஸ்வரம் தொடக்கம்', 'கல்பனாஸ்வரம் முடிவு', 'சங்கதி', 
            'சங்கதி தொடக்கம்', 'சங்கதி முடிவு', 'இயற்றியவர்', 'பாடியவர்', 
            'பாடல் விளக்கம்', 'விவரிப்பு', 'கோப்பு பெயர்'
        ])

if not os.path.exists(MOTIF_CSV_FILE):
    with open(MOTIF_CSV_FILE, 'w', newline='', encoding='utf-8-sig') as f:
        writer = csv.writer(f)
        writer.writerow(['கோப்பு பெயர்', 'தொடக்கம்', 'முடிவு', 'மோட்டிஃப் / அடுக்குகள் (Motif Layers)'])

if not os.path.exists(EMOTION_CSV_FILE):
    with open(EMOTION_CSV_FILE, 'w', newline='', encoding='utf-8-sig') as f:
        writer = csv.writer(f)
        writer.writerow(['கோப்பு பெயர்', 'தொடக்கம்', 'முடிவு', 'முதன்மை மெய்ப்பாடு (Primary Emotion Score 1)', '2-ஆம் மெய்ப்பாடு', '3-ஆம் மெய்ப்பாடு'])

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/files', methods=['GET'])
def get_files():
    try:
        files = set()
        
        # Look for audio files in both local static assets and custom storage folder (for uploads)
        base_audio_dir = os.path.join(BASE_DIR, 'static', 'audio')
        data_audio_dir = os.path.join(DATA_DIR, 'static', 'audio')
        
        if os.path.exists(base_audio_dir):
            for f in os.listdir(base_audio_dir):
                if f.endswith(('.mp3', '.wav', '.ogg', '.m4a', '.flac')):
                    files.add(f)
                    
        if base_audio_dir != data_audio_dir and os.path.exists(data_audio_dir):
            for f in os.listdir(data_audio_dir):
                if f.endswith(('.mp3', '.wav', '.ogg', '.m4a', '.flac')):
                    files.add(f)
                    
        return jsonify({'status': 'success', 'files': sorted(list(files))})
    except Exception as e:
        return jsonify({'status': 'error', 'message': str(e)}), 500

@app.route('/audio/<filename>')
def serve_audio(filename):
    # Check data directory first (where uploads are saved), then base directory (where committed files are)
    data_audio_path = os.path.join(DATA_DIR, 'static', 'audio', filename)
    if os.path.exists(data_audio_path):
        return send_from_directory(os.path.join(DATA_DIR, 'static', 'audio'), filename)
    return send_from_directory(os.path.join(BASE_DIR, 'static', 'audio'), filename)

@app.route('/upload', methods=['POST'])
def upload_file():
    if 'file' not in request.files:
        return jsonify({'status': 'error', 'message': 'No file part'}), 400
    file = request.files['file']
    if file.filename == '':
        return jsonify({'status': 'error', 'message': 'No selected file'}), 400
    if file:
        filename = secure_filename(file.filename)
        file.save(os.path.join(AUDIO_FOLDER, filename))
        return jsonify({'status': 'success', 'message': 'File uploaded successfully', 'filename': filename})

@app.route('/save', methods=['POST'])
def save_annotations():
    try:
        data = request.json
        if not data or not isinstance(data, list):
            return jsonify({'status': 'error', 'message': 'Invalid data format. Expected a JSON array.'}), 400
        
        with open(CSV_FILE, 'a', newline='', encoding='utf-8-sig') as f:
            writer = csv.writer(f)
            
            def escape_excel_date(val):
                if not val:
                    return ''
                if any(c.isdigit() for c in val) and any(c in val for c in ('-', '/', '.')):
                    return f'="{val}"'
                return val
            
            for row in data:
                writer.writerow([
                    row.get('date', ''),
                    row.get('year', ''),
                    row.get('start', ''),
                    row.get('end', ''),
                    row.get('name', ''),
                    row.get('thalam', ''),
                    row.get('kalam', ''),
                    row.get('ragam', ''),
                    row.get('mozhi', ''),
                    row.get('pann', ''),
                    row.get('instruments', ''),
                    row.get('song_type', ''),
                    row.get('alapana_type', ''),
                    row.get('alapana_type_start', ''),
                    row.get('alapana_type_end', ''),
                    escape_excel_date(row.get('niraval', '')),
                    row.get('niraval_start', ''),
                    row.get('niraval_end', ''),
                    escape_excel_date(row.get('kalpanaswaram', '')),
                    row.get('kalpanaswaram_start', ''),
                    row.get('kalpanaswaram_end', ''),
                    escape_excel_date(row.get('sangathi', '')),
                    row.get('sangathi_start', ''),
                    row.get('sangathi_end', ''),
                    row.get('composer', ''),
                    row.get('paadiyavar', ''),
                    escape_excel_date(row.get('song_description', '')),
                    escape_excel_date(row.get('narration', '')),
                    row.get('filename', '')
                ])
        
        return jsonify({'status': 'success', 'message': 'Annotations saved successfully'})
    except Exception as e:
        return jsonify({'status': 'error', 'message': str(e)}), 500

@app.route('/save_motif', methods=['POST'])
def save_motif_annotations():
    try:
        data = request.json
        if not data or not isinstance(data, list):
            return jsonify({'status': 'error', 'message': 'Invalid data format. Expected a JSON array.'}), 400
        
        with open(MOTIF_CSV_FILE, 'a', newline='', encoding='utf-8-sig') as f:
            writer = csv.writer(f)
            for row in data:
                writer.writerow([
                    row.get('filename', ''),
                    row.get('start', ''),
                    row.get('end', ''),
                    row.get('motif', '')
                ])
        
        return jsonify({'status': 'success', 'message': 'Motif Annotations saved successfully'})
    except Exception as e:
        return jsonify({'status': 'error', 'message': str(e)}), 500

@app.route('/save_emotion', methods=['POST'])
def save_emotion_annotations():
    try:
        data = request.json
        if not data or not isinstance(data, list):
            return jsonify({'status': 'error', 'message': 'Invalid data format. Expected a JSON array.'}), 400
        
        with open(EMOTION_CSV_FILE, 'a', newline='', encoding='utf-8-sig') as f:
            writer = csv.writer(f)
            for row in data:
                writer.writerow([
                    row.get('filename', ''),
                    row.get('start', ''),
                    row.get('end', ''),
                    row.get('emotion1', ''),
                    row.get('emotion2', ''),
                    row.get('emotion3', '')
                ])
        
        return jsonify({'status': 'success', 'message': 'Emotion Annotations saved successfully'})
    except Exception as e:
        return jsonify({'status': 'error', 'message': str(e)}), 500

@app.route('/download', methods=['GET'])
def download_annotations():
    try:
        return send_file(CSV_FILE, as_attachment=True, download_name='annotations_export.csv', mimetype='text/csv')
    except Exception as e:
        return jsonify({'status': 'error', 'message': str(e)}), 500

def generate_yaml(csv_path):
    def yaml_quote(s):
        s = s.replace('\\', '\\\\')
        s = s.replace('"', '\\"')
        s = s.replace('\n', '\\n')
        s = s.replace('\r', '')
        if s.startswith('=\\"') and s.endswith('\\"'):
            s = s[3:-2]
        return f'"{s}"'

    if not os.path.exists(csv_path):
        return '# No data found\n[]\n'
    
    lines = ['# Annotations exported as YAML', '---']
    with open(csv_path, 'r', encoding='utf-8-sig') as f:
        reader = csv.DictReader(f)
        rows = list(reader)
        
    if not rows:
        lines.append('[]')
    else:
        for row in rows:
            first_field = True
            for k, v in row.items():
                prefix = '- ' if first_field else '  '
                first_field = False
                val = yaml_quote(str(v)) if v else yaml_quote('')
                lines.append(prefix + yaml_quote(str(k)) + ': ' + val)
    return '\n'.join(lines) + '\n'

@app.route('/download_yaml', methods=['GET'])
def download_annotations_yaml():
    yaml_content = generate_yaml(CSV_FILE)
    return Response(
        yaml_content,
        mimetype='text/yaml',
        headers={'Content-Disposition': 'attachment; filename=annotations_export.yaml'}
    )

@app.route('/download_motif_yaml', methods=['GET'])
def download_motif_yaml():
    yaml_content = generate_yaml(MOTIF_CSV_FILE)
    return Response(
        yaml_content,
        mimetype='text/yaml',
        headers={'Content-Disposition': 'attachment; filename=motif_annotations.yaml'}
    )

@app.route('/download_emotion_yaml', methods=['GET'])
def download_emotion_yaml():
    yaml_content = generate_yaml(EMOTION_CSV_FILE)
    return Response(
        yaml_content,
        mimetype='text/yaml',
        headers={'Content-Disposition': 'attachment; filename=emotion_annotations.yaml'}
    )

@app.route('/get_motif_logs', methods=['GET'])
def get_motif_logs():
    try:
        data = []
        if os.path.exists(MOTIF_CSV_FILE):
            with open(MOTIF_CSV_FILE, 'r', encoding='utf-8-sig') as f:
                reader = csv.DictReader(f)
                for row in reader:
                    data.append(row)
        return jsonify({'status': 'success', 'data': data})
    except Exception as e:
        return jsonify({'status': 'error', 'message': str(e)}), 500

@app.route('/get_emotion_logs', methods=['GET'])
def get_emotion_logs():
    try:
        data = []
        if os.path.exists(EMOTION_CSV_FILE):
            with open(EMOTION_CSV_FILE, 'r', encoding='utf-8-sig') as f:
                reader = csv.DictReader(f)
                for row in reader:
                    data.append(row)
        return jsonify({'status': 'success', 'data': data})
    except Exception as e:
        return jsonify({'status': 'error', 'message': str(e)}), 500

if __name__ == '__main__':
    app.run(debug=True, port=5000)
